import { Injectable, Logger } from '@nestjs/common';
import { randomInt } from 'crypto';
import { ParcoursRedisService, ParcoursState } from '../../common/redis/parcours-redis.service';
import { ParcoursError } from './parcours-errors';
import { shuffledOrder, nextPosition, DIE_MIN, DIE_MAX } from './parcours-rules';
import { BOARD_SIZE, PARCOURS_BOARD } from './parcours-content';
import {
  buildDiceResultPayload,
  buildGameFinishedPayload,
  buildPlayerMovedPayload,
  buildStartedPayload,
  buildStatePayload,
  buildTurnEndPayload,
  buildTurnStartPayload,
} from './parcours.snapshot';

/**
 * Server-side engine of the Parcours des défis mode (ADR 0004).
 *
 * Phase 2 (moteur de déplacement): the server rolls a secure die, computes the bounded move, moves the
 * pawn, ends the turn and detects the arrival (cell 40 = immediate win). The server is the sole
 * authority; the client only asks to roll. Cell effects / powers come in later phases.
 */
@Injectable()
export class ParcoursEngine {
  private readonly logger = new Logger(ParcoursEngine.name);
  private broadcaster?: (pin: string, event: string, data: unknown) => void;
  private playerSender?: (pin: string, playerId: string, event: string, data: unknown) => void;
  private readonly timers = new Map<string, NodeJS.Timeout>();

  constructor(private readonly redis: ParcoursRedisService) {}

  setBroadcaster(broadcaster: (pin: string, event: string, data: unknown) => void): void {
    this.broadcaster = broadcaster;
  }
  setPlayerSender(sender: (pin: string, playerId: string, event: string, data: unknown) => void): void {
    this.playerSender = sender;
  }

  dispose(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }

  /** `pc:start` (host): WAITING -> IN_PROGRESS, shuffles the order and opens turn 0. */
  async startGame(pin: string): Promise<void> {
    const state = await this.redis.getState(pin);
    if (!state || state.status !== 'WAITING') {
      throw new ParcoursError('INVALID_STATE', `Game is ${state?.status ?? 'unknown'}, not WAITING`);
    }
    const players = await this.redis.getAllPlayers(pin);
    if (players.length < 2) {
      throw new ParcoursError('NOT_ENOUGH_PLAYERS', 'At least 2 players are required');
    }
    const order = shuffledOrder(players.map((p) => p.id));
    const first = order[0] ?? null;
    if (!first) throw new ParcoursError('NOT_ENOUGH_PLAYERS', 'No player to start the game');

    const deadline = Date.now() + state.turnDurationSec * 1000;
    const switched = await this.redis.compareAndSetState(
      pin,
      { status: 'WAITING' },
      {
        status: 'IN_PROGRESS',
        turnIndex: 0,
        currentPlayerId: first,
        turnPhase: 'TURN_START',
        deadline,
        order: JSON.stringify(order),
      },
    );
    if (!switched) return;

    this.broadcast(pin, 'pc:started', buildStartedPayload({ ...state, order }, players));
    this.broadcast(pin, 'pc:turn_start', buildTurnStartPayload({ ...state, turnIndex: 0, currentPlayerId: first, turnPhase: 'TURN_START', deadline }));
    await this.announceState(pin);
    this.scheduleTurnTimeout(pin, 0, deadline);
    this.logger.log(`Parcours game started: ${pin} (first player ${first})`);
  }

  /** `pc:roll_dice` (active player only): secure roll, bounded move, turn end / victory. */
  async rollDice(pin: string, playerId: string): Promise<void> {
    const state = await this.redis.getState(pin);
    if (!state || state.status !== 'IN_PROGRESS') {
      throw new ParcoursError('INVALID_STATE', `Game is ${state?.status ?? 'unknown'}, not IN_PROGRESS`);
    }
    if (state.currentPlayerId !== playerId) {
      throw new ParcoursError('NOT_YOUR_TURN', 'It is not your turn');
    }
    if (state.turnPhase !== 'TURN_START' && state.turnPhase !== 'POWER_SELECTION') {
      throw new ParcoursError('ALREADY_ACTED', 'The die has already been rolled this turn');
    }
    const players = await this.redis.getAllPlayers(pin);
    const player = players.find((p) => p.id === playerId);
    if (!player) throw new ParcoursError('PLAYER_NOT_FOUND', 'Player not found in this game');

    const die = randomInt(DIE_MIN, DIE_MAX + 1); // secure, server-only
    const from = player.position;
    const to = nextPosition(from, die, BOARD_SIZE);

    // Serialize the turn: only the first roll flips TURN_START/POWER_SELECTION -> MOVING.
    const switched = await this.redis.compareAndSetState(
      pin,
      { status: 'IN_PROGRESS', turnIndex: state.turnIndex },
      { turnPhase: 'MOVING' },
    );
    if (!switched) throw new ParcoursError('ALREADY_ACTED', 'The die has already been rolled this turn');

    this.clearTimer(pin);
    await this.redis.setPlayerPosition(pin, playerId, to);
    this.broadcast(pin, 'pc:dice_result', buildDiceResultPayload(playerId, die));
    this.broadcast(pin, 'pc:player_moved', buildPlayerMovedPayload(playerId, from, to));
    await this.announceState(pin);
    this.logger.log(`Parcours ${pin}: player ${playerId} rolled ${die} (${from} -> ${to})`);

    if (to >= BOARD_SIZE) {
      await this.finishGame(pin, playerId);
      return;
    }
    this.scheduleAdvance(pin, state.turnIndex);
  }

  /** A player disconnects: the game continues; Phase 2 only refreshes presence. */
  async onPlayerDisconnect(pin: string, _playerId: string): Promise<void> {
    const state = await this.redis.getState(pin);
    if (!state) return;
    await this.announceState(pin);
  }

  // ========== TURN / FINISH ==========

  private async advanceTurn(pin: string, expectedTurnIndex: number, reason: 'moved' | 'timeout'): Promise<void> {
    this.clearTimer(pin);
    const state = await this.redis.getState(pin);
    if (!state || state.status !== 'IN_PROGRESS' || state.turnIndex !== expectedTurnIndex) return;
    if (state.order.length === 0) return;

    const nextIndex = (expectedTurnIndex + 1) % state.order.length;
    const nextPlayerId = state.order[nextIndex] ?? null;
    const deadline = Date.now() + state.turnDurationSec * 1000;
    const switched = await this.redis.compareAndSetState(
      pin,
      { status: 'IN_PROGRESS', turnIndex: expectedTurnIndex },
      { turnIndex: nextIndex, currentPlayerId: nextPlayerId, turnPhase: 'TURN_START', deadline },
    );
    if (!switched) return;

    this.broadcast(pin, 'pc:turn_end', buildTurnEndPayload(expectedTurnIndex, nextPlayerId, reason));
    const next = await this.redis.getState(pin);
    if (next) this.broadcast(pin, 'pc:turn_start', buildTurnStartPayload(next));
    await this.announceState(pin);
    this.scheduleTurnTimeout(pin, nextIndex, deadline);
  }

  private async finishGame(pin: string, winnerId: string): Promise<void> {
    this.clearTimer(pin);
    const switched = await this.redis.compareAndSetState(
      pin,
      { status: 'IN_PROGRESS' },
      { status: 'FINISHED', winnerId, deadline: 0, turnPhase: 'TURN_END' },
    );
    if (!switched) return;
    const players = await this.redis.getAllPlayers(pin);
    this.broadcast(pin, 'pc:game_finished', buildGameFinishedPayload(winnerId, players));
    await this.announceState(pin);
    this.logger.log(`Parcours game finished: ${pin} (winner ${winnerId})`);
  }

  // ========== TIMERS ==========

  private scheduleAdvance(pin: string, turnIndex: number): void {
    this.clearTimer(pin);
    const timer = setTimeout(() => {
      this.timers.delete(pin);
      void this.advanceTurn(pin, turnIndex, 'moved').catch((error) =>
        this.logger.warn(`Parcours advance failed for ${pin}: ${describeError(error)}`),
      );
    }, 1200);
    this.timers.set(pin, timer);
  }

  private scheduleTurnTimeout(pin: string, turnIndex: number, deadline: number): void {
    this.clearTimer(pin);
    const delay = Math.max(0, deadline - Date.now()) + 50;
    const timer = setTimeout(() => {
      this.timers.delete(pin);
      void this.advanceTurn(pin, turnIndex, 'timeout').catch((error) =>
        this.logger.warn(`Parcours turn timeout failed for ${pin}: ${describeError(error)}`),
      );
    }, delay);
    this.timers.set(pin, timer);
  }

  private clearTimer(pin: string): void {
    const timer = this.timers.get(pin);
    if (timer) {
      clearTimeout(timer);
      this.timers.delete(pin);
    }
  }

  // ========== HELPERS ==========

  private async announceState(pin: string): Promise<void> {
    const state = await this.redis.getState(pin);
    if (!state) return;
    const players = await this.redis.getAllPlayers(pin);
    this.broadcast(pin, 'pc:state', buildStatePayload(state, players, PARCOURS_BOARD));
  }

  private broadcast(pin: string, event: string, data: unknown): void {
    this.broadcaster?.(pin, event, data);
  }
}

function describeError(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}