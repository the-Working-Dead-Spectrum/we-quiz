import { Injectable, Logger } from '@nestjs/common';
import {
  CorrectionMap,
  PetitBacRedisService,
  PETIT_BAC_TTL_SECONDS,
} from '../../common/redis/petit-bac-redis.service';
import { PetitBacError } from './petit-bac-errors';
import {
  isCopyInvalidated,
  isFinalRound,
  normalizeAnswerMap,
  PODIUM_SIZE,
  REOPEN_WINDOW_MS,
  ROUND_RESULT_DURATION_MS,
} from './petit-bac-rules';
import { buildRoundResultPayload, buildRoundStartedPayload } from './petit-bac.snapshot';
import {
  assignCopies,
  computePoints,
  ScoredCopy,
  validateCorrectionPayload,
  ValidationCopy,
} from './petit-bac.validation';
import type { FinishedGameSnapshot, FinishedRoundAnswer } from './dto/petit-bac-results.dto';

/**
 * Server-side round engine of the Petit Bac mode (ADR 0002 section 6, T-030).
 *
 * Responsibilities (the server is the sole authority on the round):
 * - close the round on its own timer when the Redis deadline expires (`ROUND_ACTIVE -> ROUND_CLOSED`);
 * - freeze the answers once closed (a `pb:submit_answers` is rejected with `INVALID_STATE`);
 * - open the 60 s reconnect window for a submitted-but-disconnected player and invalidate the copy when
 *   it elapses without a `pb:reconnect` (the invalidated flag is derived, never a DB column);
 * - auto-advance from `ROUND_RESULT` after 8 s, or on the host's `pb:next_round`;
 * - expose `openValidation` (T-031) and `markRoundScored` (D-035 idempotence) without entering
 *   `VALIDATION` itself.
 *
 * The deadline is always re-read from Redis inside the timer callback, never from memory, so a process
 * restart cannot desynchronize the chronometer. In-memory timers are a single-instance convenience
 * (same trade-off as the quiz gateway, tech debt D-003).
 */
@Injectable()
export class PetitBacRoundEngine {
  private readonly logger = new Logger(PetitBacRoundEngine.name);

  /** key `pin` -> round-close timer. */
  private readonly roundCloseTimers = new Map<string, NodeJS.Timeout>();
  /** key `${pin}:${round}` -> reopen-window timer. */
  private readonly reopenTimers = new Map<string, NodeJS.Timeout>();
  /** key `pin` -> auto-advance timer. */
  private readonly autoAdvanceTimers = new Map<string, NodeJS.Timeout>();

  /**
   * pin -> roundIndex -> round metadata (letter, startedAt, endedAt, endReason).
   * Redis only holds the current letter, so per-round history is kept in memory until the game is
   * persisted at FINISHED (single-instance trade-off, same as the timers, D-003).
   */
  private readonly roundMeta = new Map<
    string,
    Map<number, { letter: string; startedAt: number; endedAt?: number; endReason?: string }>
  >();

  /**
   * pin -> roundIndex -> scored answers exactly as broadcast in `pb:round_result` (T-032 durable
   * trace: what the players saw is what gets persisted).
   */
  private readonly roundScoredAnswers = new Map<string, Map<number, FinishedRoundAnswer[]>>();

  /** Set by the gateway: persists the snapshot when the game reaches FINISHED (T-032). */
  private onFinished?: (pin: string, snapshot: FinishedGameSnapshot) => Promise<void>;

  setFinishedHandler(
    handler: (pin: string, snapshot: FinishedGameSnapshot) => Promise<void>,
  ): void {
    this.onFinished = handler;
  }

  /** Set by the gateway: sends a frame to every socket bound to `pin` (ADR 0002 section 5). */
  private broadcaster?: (pin: string, event: string, data: unknown) => void;
  /** Set by the gateway: sends a frame to the sockets of one player only (unicast). */
  private playerSender?: (pin: string, playerId: string, event: string, data: unknown) => void;

  constructor(private readonly redis: PetitBacRedisService) {}

  /** Wires the gateway broadcast function (avoids a circular dependency gateway <-> engine). */
  setBroadcaster(broadcaster: (pin: string, event: string, data: unknown) => void): void {
    this.broadcaster = broadcaster;
  }

  /** Wires the gateway unicast function (used for `pb:validation_assigned`, ADR 0002 section 5). */
  setPlayerSender(sender: (pin: string, playerId: string, event: string, data: unknown) => void): void {
    this.playerSender = sender;
  }

  dispose(): void {
    for (const timer of this.roundCloseTimers.values()) clearTimeout(timer);
    for (const timer of this.reopenTimers.values()) clearTimeout(timer);
    for (const timer of this.autoAdvanceTimers.values()) clearTimeout(timer);
    this.roundCloseTimers.clear();
    this.reopenTimers.clear();
    this.autoAdvanceTimers.clear();
  }

  // ========== ROUND CLOSE (chronometer only) ==========

  /**
   * Arms (or re-arms) the server timer that closes the round. The remaining delay is computed from the
   * Redis deadline; the callback re-reads the state and applies a compare-and-set, so a stale timer can
   * never close the wrong round.
   */
  async armRoundClose(pin: string): Promise<void> {
    const state = await this.redis.getState(pin);
    if (!state || state.status !== 'ROUND_ACTIVE') return;
    this.clearRoundCloseTimer(pin);
    const roundIndex = state.roundIndex;
    const remaining = Math.max(0, state.deadline - Date.now());
    const timer = setTimeout(
      () => void this.runSafely(`round close of ${pin}`, () => this.closeRound(pin, roundIndex)),
      remaining,
    );
    this.roundCloseTimers.set(pin, timer);
  }

  private async closeRound(pin: string, roundIndex: number): Promise<void> {
    const state = await this.redis.getState(pin);
    if (!state || state.status !== 'ROUND_ACTIVE' || state.roundIndex !== roundIndex) return;
    const switched = await this.redis.compareAndSetState(
      pin,
      { status: 'ROUND_ACTIVE', roundIndex },
      { status: 'ROUND_CLOSED' },
    );
    if (!switched) return;

    this.clearRoundCloseTimer(pin);
    this.noteRoundEnded(pin, roundIndex, Date.now(), 'TIMEOUT');
    this.broadcast(pin, 'pb:round_closed', { roundIndex, endReason: 'TIMEOUT' });
    const windowOpened = await this.armReopenWindow(pin, roundIndex);
    if (!windowOpened) {
      // Everyone connected at round close: the peer validation opens immediately (ADR 0002 section 7).
      await this.openValidationPhase(pin, roundIndex);
    }
    this.logger.log(`Petit Bac round ${roundIndex} closed (timeout): ${pin}`);
  }

  // ========== REOPEN WINDOW (submit-then-disconnect) ==========

  /**
   * Opens the 60 s window for every player who submitted and is disconnected at round close
   * (ADR 0002 section 6). A player who never submitted is not concerned (empty copy). Returns true
   * when a window was actually scheduled (the caller then waits for it before opening the validation).
   */
  private async armReopenWindow(pin: string, roundIndex: number): Promise<boolean> {
    const answers = await this.redis.getRoundAnswers(pin, roundIndex);
    const submittedIds = Object.keys(answers);
    if (submittedIds.length === 0) return false;

    const players = await this.redis.getAllPlayers(pin);
    const connectedById = new Map(players.map((player) => [player.id, player.connected]));
    const disconnected = submittedIds.filter((id) => connectedById.get(id) === false);
    if (disconnected.length === 0) return false;

    await this.redis.setReopenDeadline(pin, roundIndex, REOPEN_WINDOW_MS);
    this.clearReopenTimer(pin, roundIndex);
    const timer = setTimeout(
      () => void this.runSafely(`reopen window of ${pin} r${roundIndex}`, () => this.onReopenExpired(pin, roundIndex)),
      REOPEN_WINDOW_MS,
    );
    this.reopenTimers.set(reopenKey(pin, roundIndex), timer);
    this.logger.debug(`Reopen window opened for ${disconnected.length} player(s) of ${pin} r${roundIndex}`);
    return true;
  }

  private async onReopenExpired(pin: string, roundIndex: number): Promise<void> {
    this.reopenTimers.delete(reopenKey(pin, roundIndex));
    const state = await this.redis.getState(pin);
    if (!state || state.status !== 'ROUND_CLOSED' || state.roundIndex !== roundIndex) return;
    // The deadline key has a PX TTL and is about to disappear: materialize the derived flag now so T-031
    // can read it after the window. No DB column is involved (ADR 0002 section 2).
    const invalidated = await this.invalidateDisconnectedCopies(pin, roundIndex);
    if (invalidated.length > 0) {
      this.logger.log(`Reopen window expired for ${pin} r${roundIndex}: ${invalidated.length} copy(ies) invalidated`);
    }
    // The window is resolved: compute the eligible set and open the peer validation (T-031).
    await this.openValidationPhase(pin, roundIndex);
  }

  private async invalidateDisconnectedCopies(pin: string, roundIndex: number): Promise<string[]> {
    const answers = await this.redis.getRoundAnswers(pin, roundIndex);
    const submittedIds = Object.keys(answers);
    if (submittedIds.length === 0) return [];

    const players = await this.redis.getAllPlayers(pin);
    const connectedById = new Map(players.map((player) => [player.id, player.connected]));
    const toInvalidate = submittedIds.filter((id) => connectedById.get(id) === false);
    if (toInvalidate.length === 0) return [];

    const client = this.redis.getClient();
    const pipeline = client.pipeline();
    pipeline.sadd(invalidatedKey(pin, roundIndex), ...toInvalidate);
    pipeline.expire(invalidatedKey(pin, roundIndex), PETIT_BAC_TTL_SECONDS);
    await pipeline.exec();
    return toInvalidate;
  }

  /**
   * Whether a player's copy is invalidated for the round (ADR 0002 section 6). True once the reopen
   * window has elapsed without a reconnect; a reconnect (`connected = '1'`) keeps the copy valid.
   */
  async isPlayerInvalidated(pin: string, roundIndex: number, playerId: string): Promise<boolean> {
    const client = this.redis.getClient();
    const [inSet, connected, reopenDeadline, answers] = await Promise.all([
      client.sismember(invalidatedKey(pin, roundIndex), playerId),
      client.hget(`pb:${pin}:connected`, playerId),
      this.redis.getReopenDeadline(pin, roundIndex),
      this.redis.getAnswers(pin, roundIndex, playerId),
    ]);
    if (Number(inSet) === 1) return true;
    return isCopyInvalidated({
      reopenDeadline,
      now: Date.now(),
      connected: connected === '1',
      submitted: answers !== null,
    });
  }

  // ========== ANSWER SUBMISSION (frozen after ROUND_CLOSED) ==========

  /**
   * `pb:submit_answers` (ADR 0002 section 4). Throws a `PetitBacError` the gateway filter turns into the
   * ADR `error` event. The atomic `HSETNX` in Redis is the real guard; the state read only selects the
   * right error code (`INVALID_STATE` after close, `INVALID_ROUND` for a stale index).
   */
  async handleSubmitAnswers(
    pin: string,
    playerId: string,
    roundIndex: number,
    rawAnswers: unknown,
  ): Promise<void> {
    const state = await this.redis.getState(pin);
    if (!state) throw new PetitBacError('GAME_NOT_FOUND', 'Game not found');
    if (state.status !== 'ROUND_ACTIVE') {
      throw new PetitBacError('INVALID_STATE', `Round is ${state.status}, answers are frozen`);
    }
    if (state.roundIndex !== roundIndex) {
      throw new PetitBacError('INVALID_ROUND', 'This round is not the current one');
    }

    const normalized = normalizeAnswerMap(rawAnswers, state.categories);
    if (!normalized.ok) throw new PetitBacError('VALIDATION_ERROR', normalized.message);

    const result = await this.redis.recordAnswers(pin, roundIndex, playerId, normalized.answers);
    if (result === 'ALREADY_SUBMITTED') {
      throw new PetitBacError('ALREADY_SUBMITTED', 'Answers already submitted for this round');
    }
    if (result === 'GAME_NOT_FOUND') throw new PetitBacError('GAME_NOT_FOUND', 'Game not found');
    if (result === 'INVALID_ROUND') throw new PetitBacError('INVALID_ROUND', 'This round is not the current one');
  }

  // ========== AUTO-ADVANCE (ROUND_RESULT -> next round | podium) ==========

  /**
   * Arms the 8 s auto-advance. Called by T-031 right after it broadcasts `pb:round_result` (the state
   * must already be `ROUND_RESULT`).
   */
  async enterRoundResult(pin: string): Promise<void> {
    const state = await this.redis.getState(pin);
    if (!state || state.status !== 'ROUND_RESULT') return;
    this.clearAutoAdvanceTimer(pin);
    const roundIndex = state.roundIndex;
    const timer = setTimeout(
      () => void this.runSafely(`auto-advance of ${pin}`, () => this.onAutoAdvance(pin, roundIndex)),
      ROUND_RESULT_DURATION_MS,
    );
    this.autoAdvanceTimers.set(pin, timer);
  }

  /** `pb:next_round` (host): skips the auto-advance wait. Throws on a wrong state. */
  async skipResultWait(pin: string): Promise<void> {
    const state = await this.redis.getState(pin);
    if (!state) throw new PetitBacError('GAME_NOT_FOUND', 'Game not found');
    if (state.status !== 'ROUND_RESULT') {
      throw new PetitBacError('INVALID_STATE', `Game is ${state.status}, not ROUND_RESULT`);
    }
    this.clearAutoAdvanceTimer(pin);
    await this.startNextRound(pin, state.roundIndex);
  }

  private async onAutoAdvance(pin: string, roundIndex: number): Promise<void> {
    this.autoAdvanceTimers.delete(pin);
    const state = await this.redis.getState(pin);
    if (!state || state.status !== 'ROUND_RESULT' || state.roundIndex !== roundIndex) return;
    await this.startNextRound(pin, roundIndex);
  }

  private async startNextRound(pin: string, currentRound: number): Promise<void> {
    const state = await this.redis.getState(pin);
    if (!state || state.status !== 'ROUND_RESULT' || state.roundIndex !== currentRound) return;

    if (isFinalRound(currentRound, state.roundCount)) {
      await this.showPodium(pin, currentRound);
      return;
    }

    const nextIndex = currentRound + 1;
    const { result, letter } = await this.redis.drawLetter(pin);
    if (result !== 'OK' || !letter) {
      // No letter left (only reachable if roundCount would exceed 26): end the game cleanly.
      await this.showPodium(pin, currentRound);
      return;
    }

    const durationMs = state.roundDurationSec * 1000;
    const deadline = Date.now() + durationMs;
    const started = await this.redis.compareAndSetState(
      pin,
      { status: 'ROUND_RESULT', roundIndex: currentRound },
      { status: 'ROUND_ACTIVE', roundIndex: nextIndex, letter, deadline },
    );
    if (!started) return;
    this.noteRoundStarted(pin, nextIndex, letter);
    await this.redis.setRoundDeadline(pin, durationMs);

    const nextState = await this.redis.getState(pin);
    if (nextState) {
      this.broadcast(pin, 'pb:round_started', buildRoundStartedPayload(nextState, letter, nextIndex));
    }
    await this.armRoundClose(pin);
    this.logger.log(`Petit Bac round ${nextIndex} started: ${pin} (letter ${letter})`);
  }

  private async showPodium(pin: string, currentRound: number): Promise<void> {
    const switched = await this.redis.compareAndSetState(
      pin,
      { status: 'ROUND_RESULT', roundIndex: currentRound },
      { status: 'FINISHED' },
    );
    if (!switched) return;
    this.clearAutoAdvanceTimer(pin);
    this.clearRoundCloseTimer(pin);

    const leaderboard = await this.redis.getLeaderboard(pin);
    const podium = leaderboard.slice(0, PODIUM_SIZE);
    this.broadcast(pin, 'pb:game_finished', { podium, finalLeaderboard: leaderboard });
    this.logger.log(`Petit Bac game finished: ${pin}`);
    await this.persistFinishedGame(pin);
  }

  /**
   * T-032: hands the finished-game snapshot to the result service for the durable PostgreSQL write.
   * The podium was already broadcast, so a write failure is only logged: players already have their
   * results and no `INTERNAL_ERROR` is sent to them.
   */
  private async persistFinishedGame(pin: string): Promise<void> {
    try {
      const snapshot = await this.buildFinishedSnapshot(pin);
      await this.onFinished?.(pin, snapshot);
    } catch (error) {
      this.logger.error(
        `Petit Bac durable write failed for ${pin}: ${describeError(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  /**
   * Assembles the snapshot from Redis (live scores, nicknames) and the in-memory round history
   * (letters, timestamps, verdicts). The maps are cleared so a long-running process does not retain
   * finished games.
   */
  private async buildFinishedSnapshot(pin: string): Promise<FinishedGameSnapshot> {
    const state = await this.redis.getState(pin);
    const players = await this.redis.getAllPlayers(pin);
    const byRound = this.roundMeta.get(pin);
    const answersByRound = this.roundScoredAnswers.get(pin);
    this.roundMeta.delete(pin);
    this.roundScoredAnswers.delete(pin);

    const rounds = (byRound ? [...byRound.entries()] : [])
      .sort((a, b) => a[0] - b[0])
      .map(([roundIndex, meta]) => ({
        roundIndex,
        letter: meta.letter,
        startedAt: new Date(meta.startedAt),
        endedAt: meta.endedAt ? new Date(meta.endedAt) : null,
        endReason: meta.endReason ?? null,
        answers: answersByRound?.get(roundIndex) ?? [],
      }));

    return {
      pin,
      finishedAt: new Date(),
      usedLetters: state?.usedLetters ?? [],
      players: players.map((player) => ({
        playerId: player.id,
        nickname: player.nickname,
        score: player.score,
      })),
      rounds,
    };
  }

  // ========== HANDOFF TO T-031 ==========

  /**
   * `ROUND_CLOSED -> VALIDATION` compare-and-set (ADR 0002 section 6). T-031 calls this once the reopen
   * window is resolved, then sends the `pb:validation_assigned` frames. Returns false if the state moved.
   */
  async openValidation(pin: string): Promise<boolean> {
    return this.redis.compareAndSetState(pin, { status: 'ROUND_CLOSED' }, { status: 'VALIDATION' });
  }

  /**
   * D-035 idempotence primitive: `SET NX` on `pb:{pin}:scored:{round}`. Returns true the first time
   * (the caller may apply `applyRoundScores`, which is a non-idempotent ZINCRBY), false afterwards.
   */
  async markRoundScored(pin: string, roundIndex: number): Promise<boolean> {
    const result = await this.redis
      .getClient()
      .set(scoredKey(pin, roundIndex), '1', 'EX', PETIT_BAC_TTL_SECONDS, 'NX');
    return result === 'OK';
  }

  // ========== PEER VALIDATION (T-031, ADR 0002 section 7) ==========

  /**
   * Opens the peer-validation phase once the round is closed and the reopen window is resolved:
   * - computes the eligible set (non-invalidated players) and the cyclic assignment;
   * - fewer than 2 eligible players -> the round is void (D2): every player scores 0, no assignment is
   *   sent and the game continues (D-033);
   * - otherwise transitions to VALIDATION and sends each corrector the anonymized copy of its target.
   *
   * There is no validation timeout (ADR 0002 v4): the phase ends only when every assigned corrector has
   * submitted (`handleCorrection`), or when a corrector disconnects (Option A, `onValidationDisconnect`).
   *
   * Idempotent: it only acts from `ROUND_CLOSED`; a second call (e.g. a redelivered close) is a no-op.
   */
  async openValidationPhase(pin: string, roundIndex: number): Promise<void> {
    const state = await this.redis.getState(pin);
    if (!state || state.status !== 'ROUND_CLOSED' || state.roundIndex !== roundIndex) return;

    const players = await this.redis.getAllPlayers(pin);
    const invalidated = await this.getInvalidatedSet(pin, roundIndex, players);
    const eligibleCount = players.filter((p) => !invalidated.has(p.id)).length;

    // AC #9: fewer than 2 eligible players -> void round, no assignment at all.
    // With the reduced cycle, assignments.length === 0 is equivalent, but the threshold is
    // checked explicitly before calling assignCopies.
    if (eligibleCount < 2) {
      await this.finalizeVoidRound(pin, roundIndex, state.letter, state.categories, players, invalidated, 'ROUND_CLOSED');
      return;
    }

    const assignments = assignCopies(players, invalidated);

    const opened = await this.openValidation(pin);
    if (!opened) return; // the state moved (another transition won the race)

    await this.redis.setValidationAssignments(pin, roundIndex, assignments);

    const roundAnswers = await this.redis.getRoundAnswers(pin, roundIndex);
    for (const assignment of assignments) {
      const targetAnswers = roundAnswers[assignment.targetId] ?? {};
      const copy = state.categories.map((categoryId) => ({
        categoryId,
        answer: targetAnswers[categoryId] ?? '',
      }));
      // deadline is always 0 now: no correction timeout (ADR 0002 v4).
      this.sendToPlayer(pin, assignment.correctorId, 'pb:validation_assigned', { roundIndex, copy, deadline: 0 });
    }

    this.logger.log(
      `Petit Bac validation opened for ${pin} r${roundIndex}: ${assignments.length} assignment(s)`,
    );
  }

  /**
   * `pb:correction` (ADR 0002 section 4). The payload must hold every category of the assigned copy
   * exactly once (`VALIDATION_ERROR` otherwise, nothing stored); a second submission returns
   * `ALREADY_SUBMITTED`. Broadcasts `pb:validation_progress` and finalizes the round early once every
   * assigned corrector has submitted.
   */
  async handleCorrection(
    pin: string,
    playerId: string,
    roundIndex: number,
    rawCorrections: unknown,
  ): Promise<void> {
    const state = await this.redis.getState(pin);
    if (!state) throw new PetitBacError('GAME_NOT_FOUND', 'Game not found');
    if (state.status !== 'VALIDATION') {
      throw new PetitBacError('INVALID_STATE', `Game is ${state.status}, not VALIDATION`);
    }
    if (state.roundIndex !== roundIndex) {
      throw new PetitBacError('INVALID_ROUND', 'This round is not the current one');
    }

    const players = await this.redis.getAllPlayers(pin);
    const invalidated = await this.getInvalidatedSet(pin, roundIndex, players);
    const assignments = assignCopies(players, invalidated);
    const assignment = assignments.find((a) => a.correctorId === playerId);
    if (!assignment) {
      // An ineligible player (invalidated, or without an assignment this round) corrects no one.
      // Targets are always eligible (reduced cycle), so no corrector loses a target anymore.
      throw new PetitBacError('VALIDATION_ERROR', 'No copy is assigned to you this round');
    }

    const validated = validateCorrectionPayload(rawCorrections, state.categories);
    if (!validated.ok) throw new PetitBacError('VALIDATION_ERROR', validated.message);

    const result = await this.redis.recordCorrections(pin, roundIndex, playerId, validated.corrections);
    if (result === 'ALREADY_CORRECTED') {
      throw new PetitBacError('ALREADY_SUBMITTED', 'Correction already submitted for this round');
    }
    if (result === 'GAME_NOT_FOUND') throw new PetitBacError('GAME_NOT_FOUND', 'Game not found');
    if (result === 'INVALID_ROUND') throw new PetitBacError('INVALID_ROUND', 'This round is not the current one');
    if (result === 'INVALID_STATE') {
      throw new PetitBacError('INVALID_STATE', `Game is ${state.status}, not VALIDATION`);
    }

    const corrections = await this.redis.getCorrections(pin, roundIndex);
    const correctedCount = Object.keys(corrections).length;
    const totalPlayers = assignments.length;
    this.broadcast(pin, 'pb:validation_progress', { roundIndex, correctedCount, totalPlayers });

    if (correctedCount >= totalPlayers) {
      await this.finalizeRound(pin, roundIndex);
    }
  }

  /**
   * Option A (ADR 0002 v4): a corrector disconnects during VALIDATION. Their copy can no longer be
   * reviewed by them, so we invalidate it (they leave the eligible cycle) and recompute the whole
   * cyclic assignment on the remaining connected players:
   * - fewer than 2 players left -> the round is void (0 point for everyone) and the game continues;
   * - otherwise the phase restarts cleanly: stored corrections are cleared, the new assignment is
   *   persisted and every remaining corrector receives a fresh `pb:validation_assigned`.
   *
   * No timeout is involved: the phase simply waits again for every (new) assignment to be submitted.
   */
  async onValidationDisconnect(pin: string, roundIndex: number, leavingPlayerId: string): Promise<void> {
    const state = await this.redis.getState(pin);
    if (!state || state.status !== 'VALIDATION' || state.roundIndex !== roundIndex) return;

    // Materialize the invalidation so the deterministic assignCopies recompute (used by
    // handleCorrection / finalizeRound) drops the leaver from the cycle everywhere.
    const client = this.redis.getClient();
    await client.sadd(invalidatedKey(pin, roundIndex), leavingPlayerId);
    await client.expire(invalidatedKey(pin, roundIndex), PETIT_BAC_TTL_SECONDS);

    const players = await this.redis.getAllPlayers(pin);
    const invalidated = await this.getInvalidatedSet(pin, roundIndex, players);

    if (players.filter((p) => !invalidated.has(p.id)).length < 2) {
      await this.finalizeVoidRound(pin, roundIndex, state.letter, state.categories, players, invalidated, 'VALIDATION');
      return;
    }

    const assignments = assignCopies(players, invalidated);

    // Restart cleanly: drop any already-submitted verdict (possibly for a now-obsolete target).
    await this.redis.clearCorrections(pin, roundIndex);
    await this.redis.setValidationAssignments(pin, roundIndex, assignments);
    this.broadcast(pin, 'pb:validation_progress', { roundIndex, correctedCount: 0, totalPlayers: assignments.length });

    const roundAnswers = await this.redis.getRoundAnswers(pin, roundIndex);
    for (const assignment of assignments) {
      const targetAnswers = roundAnswers[assignment.targetId] ?? {};
      const copy = state.categories.map((categoryId) => ({
        categoryId,
        answer: targetAnswers[categoryId] ?? '',
      }));
      this.sendToPlayer(pin, assignment.correctorId, 'pb:validation_assigned', { roundIndex, copy, deadline: 0 });
    }

    this.logger.log(
      `Petit Bac validation reassigned for ${pin} r${roundIndex} after ${leavingPlayerId} left: ${assignments.length} assignment(s)`,
    );
  }

  /**
   * Computes and applies the round scores once, then broadcasts `pb:round_result` and arms the
   * auto-advance (ADR 0002 section 6). Idempotent by construction (D-035): `markRoundScored` (SET NX)
   * is taken **before** the non-idempotent `applyRoundScores` (ZINCRBY), and the whole result is
   * recomputed from the same inputs, so a redelivered event is a no-op (same input -> same output).
   */
  private async finalizeRound(pin: string, roundIndex: number): Promise<void> {
    const state = await this.redis.getState(pin);
    if (!state || state.status !== 'VALIDATION' || state.roundIndex !== roundIndex) return;

    // Guard before any non-idempotent write: only the first caller applies the scores.
    const first = await this.markRoundScored(pin, roundIndex);
    if (!first) return;

    const players = await this.redis.getAllPlayers(pin);
    const invalidated = await this.getInvalidatedSet(pin, roundIndex, players);
    const assignments = assignCopies(players, invalidated);
    const roundAnswers = await this.redis.getRoundAnswers(pin, roundIndex);
    const storedCorrections = await this.redis.getCorrections(pin, roundIndex);

    // Invert corrector -> corrections into target -> corrections using the (deterministic) assignment.
    const correctionsByTarget: Record<string, CorrectionMap> = {};
    for (const assignment of assignments) {
      const map = storedCorrections[assignment.correctorId];
      if (map) correctionsByTarget[assignment.targetId] = map;
    }

    const copies: ValidationCopy[] = players.map((player) => ({
      playerId: player.id,
      answers: roundAnswers[player.id] ?? {},
      invalidated: invalidated.has(player.id),
    }));

    const scored = computePoints(state.categories, copies, correctionsByTarget);
    this.noteRoundScoredAnswers(pin, roundIndex, scored);
    await this.redis.applyRoundScores(
      pin,
      scored.map((copy) => ({ playerId: copy.playerId, points: copy.total })),
    );

    const switched = await this.redis.compareAndSetState(
      pin,
      { status: 'VALIDATION', roundIndex },
      { status: 'ROUND_RESULT' },
    );
    if (!switched) return; // the state moved (defensive: markRoundScored already prevents a re-entry)

    const playersAfter = await this.redis.getAllPlayers(pin);
    const leaderboard = await this.redis.getLeaderboard(pin);
    this.broadcast(
      pin,
      'pb:round_result',
      buildRoundResultPayload(roundIndex, state.letter, scored, playersAfter, leaderboard),
    );
    await this.enterRoundResult(pin);
    this.logger.log(`Petit Bac round ${roundIndex} scored for ${pin}`);
  }

  /**
   * Void round (D2 / D-033): fewer than 2 eligible players. No copy is reviewed or deemed valid;
   * every player scores 0 (invalidated players included) and the game continues. The round jumps
   * straight to `ROUND_RESULT` (no VALIDATION phase) from `fromStatus` (`ROUND_CLOSED` at round close,
   * or `VALIDATION` when a corrector disconnect empties the cycle — Option A).
   */
  private async finalizeVoidRound(
    pin: string,
    roundIndex: number,
    letter: string,
    categories: string[],
    players: Array<{ id: string }>,
    invalidated: ReadonlySet<string>,
    fromStatus: 'ROUND_CLOSED' | 'VALIDATION',
  ): Promise<void> {
    const first = await this.markRoundScored(pin, roundIndex);
    if (!first) return;

    const roundAnswers = await this.redis.getRoundAnswers(pin, roundIndex);
    const scored = players.map((player) => ({
      playerId: player.id,
      invalidated: invalidated.has(player.id),
      total: 0,
      answers: categories.map((categoryId) => ({
        categoryId,
        text: roundAnswers[player.id]?.[categoryId] ?? '',
        isCorrect: false as const,
        points: 0,
        isDuplicate: false,
      })),
    }));
    this.noteRoundScoredAnswers(pin, roundIndex, scored);

    const switched = await this.redis.compareAndSetState(
      pin,
      { status: fromStatus, roundIndex },
      { status: 'ROUND_RESULT' },
    );
    if (!switched) return;

    const playersAfter = await this.redis.getAllPlayers(pin);
    const leaderboard = await this.redis.getLeaderboard(pin);
    this.broadcast(
      pin,
      'pb:round_result',
      buildRoundResultPayload(roundIndex, letter, scored, playersAfter, leaderboard),
    );
    await this.enterRoundResult(pin);
    this.logger.log(`Petit Bac round ${roundIndex} is void (fewer than 2 eligible players) for ${pin}`);
  }

  /** The single source of truth for invalidation (ADR 0002 section 6): the `invalidated` SET, with the
   * reopen deadline / connection derivation as a fallback for a not-yet-materialized window. */
  private async getInvalidatedSet(
    pin: string,
    roundIndex: number,
    players: Array<{ id: string }>,
  ): Promise<Set<string>> {
    const invalidated = new Set<string>();
    for (const player of players) {
      if (await this.isPlayerInvalidated(pin, roundIndex, player.id)) invalidated.add(player.id);
    }
    return invalidated;
  }

  // ========== HELPERS ==========

  /** Called by the gateway when round 0 starts (the engine only starts rounds >= 1). */
  noteRoundStarted(pin: string, roundIndex: number, letter: string): void {
    let byRound = this.roundMeta.get(pin);
    if (!byRound) {
      byRound = new Map();
      this.roundMeta.set(pin, byRound);
    }
    byRound.set(roundIndex, { letter, startedAt: Date.now() });
  }

  /** Called when a round is closed (chronometer only: endReason is always `TIMEOUT` in the MVP). */
  noteRoundEnded(pin: string, roundIndex: number, endedAt: number, endReason: string): void {
    const meta = this.roundMeta.get(pin)?.get(roundIndex);
    if (meta) {
      meta.endedAt = endedAt;
      meta.endReason = endReason;
    }
  }

  /** Records the scored answers exactly as they will be broadcast in `pb:round_result`. */
  private noteRoundScoredAnswers(pin: string, roundIndex: number, scored: ScoredCopy[]): void {
    let byRound = this.roundScoredAnswers.get(pin);
    if (!byRound) {
      byRound = new Map();
      this.roundScoredAnswers.set(pin, byRound);
    }
    byRound.set(
      roundIndex,
      scored.flatMap((copy) =>
        (copy.answers ?? []).map((answer) => ({
          playerId: copy.playerId,
          categoryId: answer.categoryId,
          text: answer.text,
          isCorrect: answer.isCorrect,
          points: answer.points,
          isDuplicate: answer.isDuplicate,
        })),
      ),
    );
  }

  private broadcast(pin: string, event: string, data: unknown): void {
    this.broadcaster?.(pin, event, data);
  }

  /** Sends a frame to the sockets of a single player (unicast, e.g. `pb:validation_assigned`). */
  private sendToPlayer(pin: string, playerId: string, event: string, data: unknown): void {
    this.playerSender?.(pin, playerId, event, data);
  }

  private clearRoundCloseTimer(pin: string): void {
    const timer = this.roundCloseTimers.get(pin);
    if (timer) {
      clearTimeout(timer);
      this.roundCloseTimers.delete(pin);
    }
  }

  private clearReopenTimer(pin: string, roundIndex: number): void {
    const key = reopenKey(pin, roundIndex);
    const timer = this.reopenTimers.get(key);
    if (timer) {
      clearTimeout(timer);
      this.reopenTimers.delete(key);
    }
  }

  private clearAutoAdvanceTimer(pin: string): void {
    const timer = this.autoAdvanceTimers.get(pin);
    if (timer) {
      clearTimeout(timer);
      this.autoAdvanceTimers.delete(pin);
    }
  }

  /** Runs a timer callback without ever leaking a rejected promise (same pattern as GameGateway). */
  private async runSafely(label: string, task: () => Promise<unknown>): Promise<void> {
    try {
      await task();
    } catch (error) {
      this.logger.error(`${label} failed: ${describeError(error)}`, error instanceof Error ? error.stack : undefined);
    }
  }
}

function reopenKey(pin: string, roundIndex: number): string {
  return `${pin}:${roundIndex}`;
}

function invalidatedKey(pin: string, roundIndex: number): string {
  return `pb:${pin}:invalidated:${roundIndex}`;
}

function scoredKey(pin: string, roundIndex: number): string {
  return `pb:${pin}:scored:${roundIndex}`;
}

function describeError(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}