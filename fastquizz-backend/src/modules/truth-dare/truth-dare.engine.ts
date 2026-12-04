import { Injectable, Logger } from '@nestjs/common';
import {
  TruthDareRedisService,
  TruthDareState,
} from '../../common/redis/truth-dare-redis.service';
import { TruthDareError } from './truth-dare-errors';
import {
  TRUTH_DARE_BANK,
  TruthDareChallenge,
  TruthDareChallengeType,
  TruthDareSettings,
} from './truth-dare-content';
import { buildDeck, nextActivePlayerId } from './truth-dare-rules';
import {
  buildGameFinishedPayload,
  buildStatePayload,
  buildTurnStartedPayload,
  TruthDareChallengePayload,
} from './truth-dare.snapshot';

const CHALLENGE_BY_ID = new Map(TRUTH_DARE_BANK.map((challenge) => [challenge.id, challenge]));

/**
 * Server-side turn engine of the Truth or Dare mode (docs/truth-dare.md sections 3, 5, 7, 8, 10).
 *
 * The server is the sole authority: it designates the active player, draws the challenges (the deck never
 * leaves the server), owns the turn chronometer and advances the turn. In-memory timers are a
 * single-instance convenience (same trade-off as the quiz / Petit Bac gateways, D-003).
 */
@Injectable()
export class TruthDareEngine {
  private readonly logger = new Logger(TruthDareEngine.name);
  /** key `pin` -> turn timer. */
  private readonly turnTimers = new Map<string, NodeJS.Timeout>();
  private broadcaster?: (pin: string, event: string, data: unknown) => void;
  private playerSender?: (pin: string, playerId: string, event: string, data: unknown) => void;

  constructor(private readonly redis: TruthDareRedisService) {}

  setBroadcaster(broadcaster: (pin: string, event: string, data: unknown) => void): void {
    this.broadcaster = broadcaster;
  }
  setPlayerSender(sender: (pin: string, playerId: string, event: string, data: unknown) => void): void {
    this.playerSender = sender;
  }

  dispose(): void {
    for (const timer of this.turnTimers.values()) clearTimeout(timer);
    this.turnTimers.clear();
  }

  // ========== GAME START ==========

  /** `td:start` (host): LOBBY -> PLAYING, designates the first active player and starts turn 0. */
  async startGame(pin: string): Promise<void> {
    const state = await this.redis.getState(pin);
    if (!state || state.status !== 'LOBBY') {
      throw new TruthDareError('INVALID_STATE', `Game is ${state?.status ?? 'unknown'}, not LOBBY`);
    }
    const players = await this.redis.getAllPlayers(pin);
    const connected = new Set(players.filter((p) => p.connected).map((p) => p.id));
    if (connected.size < state.minPlayers) {
      throw new TruthDareError('NOT_ENOUGH_PLAYERS', `At least ${state.minPlayers} connected players are required`);
    }
    const order = players.map((p) => p.id);
    const first = order.find((id) => connected.has(id)) ?? null;
    if (!first) throw new TruthDareError('NOT_ENOUGH_PLAYERS', 'No connected player to start the game');

    const switched = await this.redis.compareAndSetState(
      pin,
      { status: 'LOBBY' },
      {
        status: 'PLAYING',
        turnIndex: 0,
        activePlayerId: first,
        turnPhase: 'CHOOSING',
        deadline: Date.now() + state.turnDurationSec * 1000,
      },
    );
    if (!switched) return;
    await this.announceTurn(pin);
    this.logger.log(`Truth or Dare game started: ${pin} (first player ${first})`);
  }

  // ========== TURN ACTIONS ==========

  /** `td:choose` (active player): draws a challenge of the chosen type and opens the CHALLENGE phase. */
  async handleChoose(
    pin: string,
    playerId: string,
    turnIndex: number,
    choice: TruthDareChallengeType,
  ): Promise<void> {
    const state = await this.requireActiveTurn(pin, playerId, turnIndex, 'CHOOSING');
    const challenge = await this.drawChallenge(pin, choice, state);
    if (!challenge) {
      throw new TruthDareError('VALIDATION_ERROR', 'No challenge is available for this choice');
    }
    const switched = await this.redis.compareAndSetState(
      pin,
      { status: 'PLAYING', turnIndex },
      { turnPhase: 'CHALLENGE', deadline: Date.now() + state.turnDurationSec * 1000 },
    );
    if (!switched) return;

    const payload: TruthDareChallengePayload = {
      turnIndex,
      playerId,
      type: challenge.type,
      content: challenge.content,
      category: challenge.category,
      intensity: challenge.intensity,
    };
    this.broadcast(pin, 'td:challenge', payload);
    await this.announceState(pin);
    this.armTurnTimer(pin, turnIndex);
  }

  /** `td:complete` (active player): closes the turn as COMPLETED and advances. */
  async handleComplete(pin: string, playerId: string, turnIndex: number): Promise<void> {
    await this.requireActiveTurn(pin, playerId, turnIndex);
    await this.advanceTurn(pin, turnIndex, 'COMPLETED', playerId);
  }

  /** `td:pass` (active player): consumes one joker, closes the turn as PASSED and advances. */
  async handlePass(pin: string, playerId: string, turnIndex: number): Promise<void> {
    await this.requireActiveTurn(pin, playerId, turnIndex);
    const consumed = await this.redis.consumeJoker(pin, playerId);
    if (!consumed) throw new TruthDareError('NO_JOKER_LEFT', 'You have no joker left this game');
    await this.advanceTurn(pin, turnIndex, 'PASSED', playerId);
  }

  /** `td:stop` (host): ends the game early. */
  async stopGame(pin: string): Promise<void> {
    const state = await this.redis.getState(pin);
    if (!state || (state.status !== 'PLAYING' && state.status !== 'LOBBY')) {
      throw new TruthDareError('INVALID_STATE', `Game is ${state?.status ?? 'unknown'}, cannot stop`);
    }
    const switched = await this.redis.compareAndSetState(
      pin,
      { status: state.status },
      { status: 'FINISHED', activePlayerId: null, deadline: 0 },
    );
    if (!switched) return;
    this.clearTurnTimer(pin);
    const players = await this.redis.getAllPlayers(pin);
    this.broadcast(pin, 'td:game_finished', buildGameFinishedPayload(state, players));
    this.logger.log(`Truth or Dare game stopped by host: ${pin}`);
  }

  // ========== DISCONNECT / TIMEOUT ==========

  /** A player disconnects: if it is their active turn, the turn is skipped (never blocks the game). */
  async onPlayerDisconnect(pin: string, playerId: string): Promise<void> {
    const state = await this.redis.getState(pin);
    if (!state || state.status !== 'PLAYING') return;
    if (state.activePlayerId === playerId) {
      await this.advanceTurn(pin, state.turnIndex, 'COMPLETED', playerId);
    } else {
      await this.announceState(pin);
    }
  }

  /** Turn chronometer expired: the turn is auto-completed and the game advances. */
  private async onTurnTimeout(pin: string, turnIndex: number): Promise<void> {
    this.turnTimers.delete(pin);
    const state = await this.redis.getState(pin);
    if (!state || state.status !== 'PLAYING' || state.turnIndex !== turnIndex) return;
    await this.advanceTurn(pin, turnIndex, 'COMPLETED', state.activePlayerId);
  }

  // ========== TURN ADVANCE ==========

  private async advanceTurn(
    pin: string,
    currentTurn: number,
    outcome: 'COMPLETED' | 'PASSED',
    playerId: string | null,
  ): Promise<void> {
    const state = await this.redis.getState(pin);
    if (!state || state.status !== 'PLAYING' || state.turnIndex !== currentTurn) return;

    if (playerId) {
      this.broadcast(pin, 'td:turn_completed', { turnIndex: currentTurn, playerId, outcome });
    }

    const nextIndex = currentTurn + 1;
    if (nextIndex >= state.turnCount) {
      const switched = await this.redis.compareAndSetState(
        pin,
        { status: 'PLAYING', turnIndex: currentTurn },
        { status: 'FINISHED', activePlayerId: null, deadline: 0 },
      );
      if (!switched) return;
      this.clearTurnTimer(pin);
      const players = await this.redis.getAllPlayers(pin);
      this.broadcast(pin, 'td:game_finished', buildGameFinishedPayload(state, players));
      this.logger.log(`Truth or Dare game finished: ${pin}`);
      return;
    }

    const players = await this.redis.getAllPlayers(pin);
    const order = players.map((p) => p.id);
    const connected = new Set(players.filter((p) => p.connected).map((p) => p.id));
    const nextActive = nextActivePlayerId(order, playerId ?? state.activePlayerId, connected);

    const switched = await this.redis.compareAndSetState(
      pin,
      { status: 'PLAYING', turnIndex: currentTurn },
      {
        turnIndex: nextIndex,
        activePlayerId: nextActive,
        turnPhase: 'CHOOSING',
        deadline: nextActive ? Date.now() + state.turnDurationSec * 1000 : 0,
      },
    );
    if (!switched) return;

    if (nextActive) {
      await this.announceTurn(pin);
    } else {
      // Nobody else connected: pause (no timer) and wait for a reconnect to resume.
      this.clearTurnTimer(pin);
      await this.announceState(pin);
      this.logger.debug(`Truth or Dare ${pin} paused: no connected player for turn ${nextIndex}`);
    }
  }

  // ========== HELPERS ==========

  private async requireActiveTurn(
    pin: string,
    playerId: string,
    turnIndex: number,
    expectedPhase?: TruthDareState['turnPhase'],
  ): Promise<TruthDareState> {
    const state = await this.redis.getState(pin);
    if (!state || state.status !== 'PLAYING') {
      throw new TruthDareError('INVALID_STATE', `Game is ${state?.status ?? 'unknown'}, not PLAYING`);
    }
    if (state.turnIndex !== turnIndex) {
      throw new TruthDareError('INVALID_STATE', 'This turn is not the current one');
    }
    if (state.activePlayerId !== playerId) {
      throw new TruthDareError('NOT_YOUR_TURN', 'It is not your turn');
    }
    if (expectedPhase && state.turnPhase !== expectedPhase) {
      throw new TruthDareError('ALREADY_ACTED', `The turn is in ${state.turnPhase}, not ${expectedPhase}`);
    }
    return state;
  }

  /** Pops the next challenge of a type, rebuilding the deck when exhausted, avoiding consecutive categories. */
  private async drawChallenge(
    pin: string,
    type: TruthDareChallengeType,
    state: TruthDareState,
  ): Promise<TruthDareChallenge | null> {
    let id = await this.redis.drawFromDeck(pin, type);
    if (!id) {
      const settings: TruthDareSettings = {
        minPlayers: state.minPlayers,
        maxPlayers: state.maxPlayers,
        turnCount: state.turnCount,
        turnDurationSec: state.turnDurationSec,
        maxIntensity: state.maxIntensity,
        categories: state.categories,
        jokersPerPlayer: state.jokersPerPlayer,
      };
      const deck = buildDeck(type, settings);
      await this.redis.setDeck(pin, type, deck.map((challenge) => challenge.id));
      id = await this.redis.drawFromDeck(pin, type);
    }
    if (!id) return null;

    let challenge = CHALLENGE_BY_ID.get(id) ?? null;
    const lastCategory = await this.redis.getLastCategory(pin);
    if (challenge && lastCategory && challenge.category === lastCategory) {
      const remaining = await this.redis.deckLength(pin, type);
      if (remaining > 0) {
        const secondId = await this.redis.drawFromDeck(pin, type);
        const second = secondId ? CHALLENGE_BY_ID.get(secondId) ?? null : null;
        // Put the first one back (drawn last) and use the second if it differs, else keep the first.
        await this.redis.pushToDeck(pin, type, id);
        if (second && second.category !== lastCategory) {
          challenge = second;
        }
      }
    }
    if (challenge) await this.redis.setLastCategory(pin, challenge.category);
    return challenge;
  }

  private async announceTurn(pin: string): Promise<void> {
    const state = await this.redis.getState(pin);
    if (!state) return;
    this.broadcast(pin, 'td:turn_started', buildTurnStartedPayload(state));
    await this.announceState(pin);
    this.armTurnTimer(pin, state.turnIndex);
  }

  private async announceState(pin: string): Promise<void> {
    const state = await this.redis.getState(pin);
    if (!state) return;
    const players = await this.redis.getAllPlayers(pin);
    this.broadcast(pin, 'td:state', buildStatePayload(state, players));
  }

  private armTurnTimer(pin: string, turnIndex: number): void {
    this.clearTurnTimer(pin);
    const state = this.redis.getState(pin);
    void state.then((current) => {
      if (!current || current.status !== 'PLAYING' || current.turnIndex !== turnIndex) return;
      const remaining = Math.max(0, current.deadline - Date.now());
      const timer = setTimeout(
        () => void this.runSafely(`turn timeout of ${pin} t${turnIndex}`, () => this.onTurnTimeout(pin, turnIndex)),
        remaining,
      );
      this.turnTimers.set(pin, timer);
    });
  }

  private clearTurnTimer(pin: string): void {
    const timer = this.turnTimers.get(pin);
    if (timer) {
      clearTimeout(timer);
      this.turnTimers.delete(pin);
    }
  }

  private broadcast(pin: string, event: string, data: unknown): void {
    this.broadcaster?.(pin, event, data);
  }

  private async runSafely(label: string, task: () => Promise<unknown>): Promise<void> {
    try {
      await task();
    } catch (error) {
      this.logger.error(`${label} failed: ${describeError(error)}`, error instanceof Error ? error.stack : undefined);
    }
  }
}

function describeError(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}