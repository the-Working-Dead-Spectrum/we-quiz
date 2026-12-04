import { Injectable, OnModuleInit, OnModuleDestroy, Logger } from '@nestjs/common';
import Redis from 'ioredis';
import { ConfigService } from '@nestjs/config';

/** Live status stored in Redis (ADR 0002 section 2). */
export type PetitBacStatusValue =
  | 'LOBBY'
  | 'ROUND_ACTIVE'
  | 'ROUND_CLOSED'
  | 'VALIDATION'
  | 'ROUND_RESULT'
  | 'FINISHED'
  | 'ABANDONED';

export const PETIT_BAC_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

export interface PetitBacState {
  status: PetitBacStatusValue;
  roundIndex: number;
  letter: string;
  usedLetters: string[];
  deadline: number; // epoch ms, 0 when no round is running
  roundCount: number;
  roundDurationSec: number;
  categories: string[];
  maxPlayers: number;
}

export interface CreatePetitBacInput {
  roundCount: number;
  roundDurationSec: number;
  maxPlayers: number;
  categories: string[];
  hostToken: string;
  /** The host is a player too (ADR 0002 section 4): the inverse index carries its id. */
  hostPlayerId?: string;
}

/** Immutable part of a player, stored as JSON. The score lives in the `scores` ZSET. */
export interface PetitBacPlayerProfile {
  id: string;
  nickname: string;
  joinedAt: number;
}

export interface PetitBacPlayerData extends PetitBacPlayerProfile {
  score: number;
  connected: boolean;
}

/** categoryId -> answer text. */
export type AnswerMap = Record<string, string>;
/** categoryId -> isCorrect. */
export type CorrectionMap = Record<string, boolean>;

export type AddPlayerResult =
  | 'OK'
  | 'GAME_NOT_FOUND'
  | 'GAME_ALREADY_STARTED'
  | 'ROOM_FULL'
  | 'NICKNAME_TAKEN';

export type RecordAnswersResult = 'OK' | 'GAME_NOT_FOUND' | 'INVALID_ROUND' | 'ALREADY_SUBMITTED';
export type RecordCorrectionsResult =
  | 'OK'
  | 'GAME_NOT_FOUND'
  | 'INVALID_ROUND'
  | 'INVALID_STATE'
  | 'ALREADY_CORRECTED';
export type DrawLetterResult = 'OK' | 'GAME_NOT_FOUND' | 'LETTERS_EXHAUSTED';

export interface StateExpectation {
  status: PetitBacStatusValue | 'NOT_FINISHED';
  roundIndex?: number;
}

export type StateUpdates = Partial<
  Record<'status' | 'roundIndex' | 'letter' | 'deadline' | 'usedLetters', string | number>
>;

export const PETIT_BAC_TTL_SECONDS = 86400; // 24 hours
const DEFAULT_MAX_PLAYERS = 8;

// ========== LUA SCRIPTS (atomic multi-key operations) ==========

/**
 * Atomic player join: status check, capacity check, case/accent-insensitive nickname uniqueness
 * (HSETNX), then creation of the profile, the score and the connected flag.
 * KEYS: state, nicknames, players, scores, connected
 * ARGV: nicknameKey, playerId, profileJson, ttlSeconds, defaultMaxPlayers
 */
const ADD_PLAYER_SCRIPT = `
local status = redis.call('HGET', KEYS[1], 'status')
if not status then return 'GAME_NOT_FOUND' end
if status ~= 'LOBBY' then return 'GAME_ALREADY_STARTED' end
local maxPlayers = tonumber(redis.call('HGET', KEYS[1], 'maxPlayers')) or tonumber(ARGV[5])
if redis.call('HLEN', KEYS[3]) >= maxPlayers then return 'ROOM_FULL' end
if redis.call('HSETNX', KEYS[2], ARGV[1], ARGV[2]) == 0 then return 'NICKNAME_TAKEN' end
redis.call('HSET', KEYS[3], ARGV[2], ARGV[3])
redis.call('ZADD', KEYS[4], 0, ARGV[2])
redis.call('HSET', KEYS[5], ARGV[2], '1')
for i = 1, 5 do redis.call('EXPIRE', KEYS[i], ARGV[4]) end
return 'OK'
`;

/**
 * Atomic answer submission: only during ROUND_ACTIVE, only for the current round, one submission per
 * player (HSETNX). A second call returns ALREADY_SUBMITTED and leaves the stored copy untouched.
 * KEYS: state, answers ; ARGV: roundIndex, playerId, answersJson, ttlSeconds
 */
const RECORD_ANSWERS_SCRIPT = `
local status = redis.call('HGET', KEYS[1], 'status')
if not status then return 'GAME_NOT_FOUND' end
if status ~= 'ROUND_ACTIVE' then return 'INVALID_ROUND' end
if redis.call('HGET', KEYS[1], 'roundIndex') ~= ARGV[1] then return 'INVALID_ROUND' end
if redis.call('HSETNX', KEYS[2], ARGV[2], ARGV[3]) == 0 then return 'ALREADY_SUBMITTED' end
redis.call('EXPIRE', KEYS[2], ARGV[4])
return 'OK'
`;

/**
 * Atomic correction submission: one correction set per corrector and round (HSETNX). Peer validation
 * is the single point of control of the VALIDATION phase (T-031): a correction is accepted **only**
 * while the game is in VALIDATION, so a late correction after ROUND_RESULT is rejected with
 * INVALID_STATE and can never alter a scored round.
 * KEYS: state, corrections ; ARGV: roundIndex, correctorPlayerId, correctionsJson, ttlSeconds
 */
const RECORD_CORRECTIONS_SCRIPT = `
local status = redis.call('HGET', KEYS[1], 'status')
if not status then return 'GAME_NOT_FOUND' end
if status ~= 'VALIDATION' then return 'INVALID_STATE' end
if redis.call('HGET', KEYS[1], 'roundIndex') ~= ARGV[1] then return 'INVALID_ROUND' end
if redis.call('HSETNX', KEYS[2], ARGV[2], ARGV[3]) == 0 then return 'ALREADY_CORRECTED' end
redis.call('EXPIRE', KEYS[2], ARGV[4])
return 'OK'
`;

/**
 * Compare-and-set on the state hash (prevents double start, double round close, double score
 * application). KEYS: state ; ARGV: expectedStatus | 'NOT_FINISHED', expectedRoundIndex | '',
 * then field/value pairs.
 */
const COMPARE_AND_SET_STATE_SCRIPT = `
local status = redis.call('HGET', KEYS[1], 'status')
if not status then return 0 end
if ARGV[1] == 'NOT_FINISHED' then
  if status == 'FINISHED' then return 0 end
elseif status ~= ARGV[1] then
  return 0
end
if ARGV[2] ~= '' and redis.call('HGET', KEYS[1], 'roundIndex') ~= ARGV[2] then return 0 end
for i = 3, #ARGV, 2 do redis.call('HSET', KEYS[1], ARGV[i], ARGV[i + 1]) end
return 1
`;

/**
 * Atomic letter draw without repetition: reads `usedLetters`, picks a random remaining letter and
 * writes both `letter` and `usedLetters` back in the same script.
 * KEYS: state ; ARGV: alphabet
 */
const DRAW_LETTER_SCRIPT = `
local status = redis.call('HGET', KEYS[1], 'status')
if not status then return 'GAME_NOT_FOUND' end
local used = {}
local raw = redis.call('HGET', KEYS[1], 'usedLetters')
if raw and raw ~= '' then
  for letter in string.gmatch(raw, '"([A-Z])"') do used[letter] = true end
end
local remaining = {}
for i = 1, #ARGV[1] do
  local letter = string.sub(ARGV[1], i, i)
  if not used[letter] then remaining[#remaining + 1] = letter end
end
if #remaining == 0 then return 'LETTERS_EXHAUSTED' end
local letter = remaining[math.random(#remaining)]
used[letter] = true
local parts = {}
for drawn in pairs(used) do parts[#parts + 1] = '"' .. drawn .. '"' end
table.sort(parts)
redis.call('HSET', KEYS[1], 'letter', letter)
redis.call('HSET', KEYS[1], 'usedLetters', '[' .. table.concat(parts, ',') .. ']')
return letter
`;

/**
 * Sets the connected flag only if the player still exists (never recreates keys of a deleted game).
 * KEYS: players, connected ; ARGV: playerId, '1' | '0'
 */
const SET_CONNECTED_SCRIPT = `
if redis.call('HEXISTS', KEYS[1], ARGV[1]) == 0 then return 0 end
redis.call('HSET', KEYS[2], ARGV[1], ARGV[2])
return 1
`;

@Injectable()
export class PetitBacRedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PetitBacRedisService.name);
  private client: Redis;

  constructor(private configService: ConfigService) {}

  async onModuleInit() {
    const redisUrl = this.configService.get<string>('redis.url');
    if (!redisUrl) {
      throw new Error('UPSTASH_REDIS_URL is not configured');
    }

    const url = new URL(redisUrl);
    this.client = new Redis({
      host: url.hostname,
      port: parseInt(url.port || '6379', 10),
      password: url.password || undefined,
      username: url.username || undefined,
      maxRetriesPerRequest: 3,
      retryStrategy: (times: number) => Math.min(times * 50, 2000),
      enableReadyCheck: true,
      lazyConnect: true,
      tls: url.protocol === 'rediss:' ? { rejectUnauthorized: true } : undefined,
    });

    this.client.on('error', (err) => this.logger.error('Redis client error', err));
    await this.client.connect();
  }

  async onModuleDestroy() {
    await this.client.quit();
  }

  getClient(): Redis {
    return this.client;
  }

  // ========== KEY GENERATORS (ADR 0002 section 3) ==========
  private stateKey(pin: string): string {
    return `pb:${pin}:state`;
  }

  private playersKey(pin: string): string {
    return `pb:${pin}:players`;
  }

  private scoresKey(pin: string): string {
    return `pb:${pin}:scores`;
  }

  private connectedKey(pin: string): string {
    return `pb:${pin}:connected`;
  }

  private nicknamesKey(pin: string): string {
    return `pb:${pin}:nicknames`;
  }

  private hostTokenKey(pin: string): string {
    return `pb:${pin}:host_token`;
  }

  private playerTokenKey(pin: string, playerId: string): string {
    return `pb:${pin}:player_token:${playerId}`;
  }

  private tokenIndexKey(token: string): string {
    return `pb:token:${token}`;
  }

  private answersKey(pin: string, round: number): string {
    return `pb:${pin}:answers:${round}`;
  }

  private correctionsKey(pin: string, round: number): string {
    return `pb:${pin}:corrections:${round}`;
  }

  private deadlineKey(pin: string): string {
    return `pb:${pin}:deadline`;
  }

  private reopenDeadlineKey(pin: string, round: number): string {
    return `pb:${pin}:reopen_deadline:${round}`;
  }

  private validationDeadlineKey(pin: string, round: number): string {
    return `pb:${pin}:validation_deadline:${round}`;
  }

  private validationAssignmentsKey(pin: string, round: number): string {
    return `pb:${pin}:validation_assignments:${round}`;
  }

  private lastRoundResultKey(pin: string): string {
    return `pb:${pin}:last_round_result`;
  }

  private scoredKey(pin: string, round: number): string {
    return `pb:${pin}:scored:${round}`;
  }

  // ========== GAME STATE ==========
  async createGame(pin: string, input: CreatePetitBacInput): Promise<void> {
    const pipeline = this.client.multi();
    pipeline.hset(this.stateKey(pin), {
      status: 'LOBBY',
      roundIndex: '-1',
      letter: '',
      usedLetters: '[]',
      deadline: '0',
      roundCount: input.roundCount.toString(),
      roundDurationSec: input.roundDurationSec.toString(),
      categories: JSON.stringify(input.categories),
      maxPlayers: input.maxPlayers.toString(),
    });
    pipeline.expire(this.stateKey(pin), PETIT_BAC_TTL_SECONDS);
    pipeline.set(this.hostTokenKey(pin), input.hostToken, 'EX', PETIT_BAC_TTL_SECONDS);
    // The host inverse index exists from creation: `pb:host_reconnect` resolves the pin (and the host
    // player id) from the token alone.
    pipeline.set(
      this.tokenIndexKey(input.hostToken),
      JSON.stringify({ pin, playerId: input.hostPlayerId }),
      'EX',
      PETIT_BAC_TTL_SECONDS,
    );
    await pipeline.exec();
    this.logger.log(`Petit Bac state created for PIN: ${pin}`);
  }

  async getState(pin: string): Promise<PetitBacState | null> {
    const data = await this.client.hgetall(this.stateKey(pin));
    if (!data || Object.keys(data).length === 0) return null;

    return {
      status: data.status as PetitBacStatusValue,
      roundIndex: toInt(data.roundIndex, -1),
      letter: data.letter ?? '',
      usedLetters: parseJsonArray(data.usedLetters),
      deadline: toInt(data.deadline, 0),
      roundCount: toInt(data.roundCount, 0),
      roundDurationSec: toInt(data.roundDurationSec, 0),
      categories: parseJsonArray(data.categories),
      maxPlayers: toInt(data.maxPlayers, DEFAULT_MAX_PLAYERS),
    };
  }

  /** Atomically applies `updates` if the current state matches `expected`. */
  async compareAndSetState(
    pin: string,
    expected: StateExpectation,
    updates: StateUpdates,
  ): Promise<boolean> {
    const fieldValues: string[] = [];
    for (const [field, value] of Object.entries(updates)) {
      if (value !== undefined) fieldValues.push(field, String(value));
    }
    const result = await this.client.eval(
      COMPARE_AND_SET_STATE_SCRIPT,
      1,
      this.stateKey(pin),
      expected.status,
      expected.roundIndex === undefined ? '' : String(expected.roundIndex),
      ...fieldValues,
    );
    return Number(result) === 1;
  }

  // ========== HOST TOKEN ==========
  async saveHostToken(pin: string, hostToken: string): Promise<void> {
    const pipeline = this.client.pipeline();
    pipeline.set(this.hostTokenKey(pin), hostToken, 'EX', PETIT_BAC_TTL_SECONDS);
    pipeline.set(this.tokenIndexKey(hostToken), JSON.stringify({ pin }), 'EX', PETIT_BAC_TTL_SECONDS);
    await pipeline.exec();
  }

  async getHostToken(pin: string): Promise<string | null> {
    return this.client.get(this.hostTokenKey(pin));
  }

  /** Resolves a host token to its pin, or null when unknown/expired (ADR 0002 section 8). */
  async getHostPin(hostToken: string): Promise<string | null> {
    const data = await this.client.get(this.tokenIndexKey(hostToken));
    if (!data) return null;
    return (JSON.parse(data) as { pin: string }).pin;
  }

  /**
   * Resolves a host token to its pin and the host player id, or null when unknown/expired.
   * `pb:host_reconnect` needs the player id to rebind the socket as a player (ADR 0002 section 4).
   */
  async getHostTokenData(hostToken: string): Promise<{ pin: string; playerId?: string } | null> {
    const data = await this.client.get(this.tokenIndexKey(hostToken));
    if (!data) return null;
    return JSON.parse(data) as { pin: string; playerId?: string };
  }

  // ========== PLAYERS ==========
  /** Atomic join (see ADD_PLAYER_SCRIPT). `nicknameKey` is the normalized nickname. */
  async addPlayer(
    pin: string,
    profile: PetitBacPlayerProfile,
    nicknameKey: string,
  ): Promise<AddPlayerResult> {
    const result = await this.client.eval(
      ADD_PLAYER_SCRIPT,
      5,
      this.stateKey(pin),
      this.nicknamesKey(pin),
      this.playersKey(pin),
      this.scoresKey(pin),
      this.connectedKey(pin),
      nicknameKey,
      profile.id,
      JSON.stringify(profile),
      PETIT_BAC_TTL_SECONDS,
      DEFAULT_MAX_PLAYERS,
    );
    return result as AddPlayerResult;
  }

  /** All players of the game, ordered by join time (arrival order). */
  async getAllPlayers(pin: string): Promise<PetitBacPlayerData[]> {
    const results = await this.client
      .pipeline()
      .hgetall(this.playersKey(pin))
      .zrange(this.scoresKey(pin), 0, -1, 'WITHSCORES')
      .hgetall(this.connectedKey(pin))
      .exec();
    const [profiles, scoresFlat, connected] = unwrapPipeline(results) as [
      Record<string, string> | null,
      string[] | null,
      Record<string, string> | null,
    ];

    const scores = new Map<string, number>();
    const flat = scoresFlat ?? [];
    for (let i = 0; i + 1 < flat.length; i += 2) {
      scores.set(flat[i], toInt(flat[i + 1], 0));
    }

    return Object.values(profiles ?? {})
      .map((json) => JSON.parse(json) as PetitBacPlayerProfile)
      .map((profile) => ({
        ...profile,
        score: scores.get(profile.id) ?? 0,
        connected: connected?.[profile.id] === '1',
      }))
      .sort((a, b) => a.joinedAt - b.joinedAt);
  }

  async setConnected(pin: string, playerId: string, connected: boolean): Promise<void> {
    await this.client.eval(
      SET_CONNECTED_SCRIPT,
      2,
      this.playersKey(pin),
      this.connectedKey(pin),
      playerId,
      connected ? '1' : '0',
    );
  }

  async getPlayerCount(pin: string): Promise<number> {
    return this.client.hlen(this.playersKey(pin));
  }

  async getPlayerIds(pin: string): Promise<string[]> {
    return (await this.client.hkeys(this.playersKey(pin))) ?? [];
  }

  // ========== PLAYER TOKEN (RECONNECTION) ==========
  async savePlayerToken(token: string, pin: string, playerId: string): Promise<void> {
    const pipeline = this.client.pipeline();
    pipeline.set(
      this.tokenIndexKey(token),
      JSON.stringify({ pin, playerId }),
      'EX',
      PETIT_BAC_TTL_SECONDS,
    );
    pipeline.set(this.playerTokenKey(pin, playerId), token, 'EX', PETIT_BAC_TTL_SECONDS);
    await pipeline.exec();
  }

  async getPlayerTokenData(token: string): Promise<{ pin: string; playerId: string } | null> {
    const data = await this.client.get(this.tokenIndexKey(token));
    if (!data) return null;
    return JSON.parse(data) as { pin: string; playerId: string };
  }

  async getTokenByPlayer(pin: string, playerId: string): Promise<string | null> {
    return this.client.get(this.playerTokenKey(pin, playerId));
  }

  async deletePlayerToken(token: string): Promise<void> {
    const data = await this.getPlayerTokenData(token);
    if (!data) return;
    const pipeline = this.client.pipeline();
    pipeline.del(this.tokenIndexKey(token));
    pipeline.del(this.playerTokenKey(data.pin, data.playerId));
    await pipeline.exec();
  }

  // ========== ANSWERS ==========
  /** Atomic submission: one copy per player and round (see RECORD_ANSWERS_SCRIPT). */
  async recordAnswers(
    pin: string,
    round: number,
    playerId: string,
    answers: AnswerMap,
  ): Promise<RecordAnswersResult> {
    const result = await this.client.eval(
      RECORD_ANSWERS_SCRIPT,
      2,
      this.stateKey(pin),
      this.answersKey(pin, round),
      String(round),
      playerId,
      JSON.stringify(answers),
      PETIT_BAC_TTL_SECONDS,
    );
    return result as RecordAnswersResult;
  }

  async getAnswers(pin: string, round: number, playerId: string): Promise<AnswerMap | null> {
    const data = await this.client.hget(this.answersKey(pin, round), playerId);
    return data ? (JSON.parse(data) as AnswerMap) : null;
  }

  /** Every copy of a round: playerId -> answers. */
  async getRoundAnswers(pin: string, round: number): Promise<Record<string, AnswerMap>> {
    const data = await this.client.hgetall(this.answersKey(pin, round));
    return Object.fromEntries(
      Object.entries(data ?? {}).map(([playerId, json]) => [playerId, JSON.parse(json) as AnswerMap]),
    );
  }

  // ========== CORRECTIONS ==========
  /** Atomic correction submission: one correction set per corrector and round. */
  async recordCorrections(
    pin: string,
    round: number,
    correctorPlayerId: string,
    corrections: CorrectionMap,
  ): Promise<RecordCorrectionsResult> {
    const result = await this.client.eval(
      RECORD_CORRECTIONS_SCRIPT,
      2,
      this.stateKey(pin),
      this.correctionsKey(pin, round),
      String(round),
      correctorPlayerId,
      JSON.stringify(corrections),
      PETIT_BAC_TTL_SECONDS,
    );
    return result as RecordCorrectionsResult;
  }

  /** Every correction of a round: correctorPlayerId -> corrections. */
  async getCorrections(pin: string, round: number): Promise<Record<string, CorrectionMap>> {
    const data = await this.client.hgetall(this.correctionsKey(pin, round));
    return Object.fromEntries(
      Object.entries(data ?? {}).map(([correctorId, json]) => [
        correctorId,
        JSON.parse(json) as CorrectionMap,
      ]),
    );
  }

  /**
   * Clears every stored correction of a round. Used by Option A (ADR 0002 v4): when a corrector
   * disconnects during VALIDATION the assignment is recomputed and the phase restarts cleanly, so
   * already-submitted verdicts (possibly for a now-obsolete target) are dropped.
   */
  async clearCorrections(pin: string, round: number): Promise<void> {
    await this.client.del(this.correctionsKey(pin, round));
  }

  // ========== DEADLINES ==========
  async setRoundDeadline(pin: string, durationMs: number): Promise<void> {
    const endTime = Date.now() + durationMs;
    await this.client
      .multi()
      .set(this.deadlineKey(pin), endTime.toString(), 'PX', durationMs)
      .hset(this.stateKey(pin), 'deadline', endTime.toString())
      .exec();
  }

  async getRoundTimeRemaining(pin: string): Promise<number> {
    const endTimeStr = await this.client.get(this.deadlineKey(pin));
    if (!endTimeStr) return 0;
    return Math.max(0, parseInt(endTimeStr, 10) - Date.now());
  }

  /** 60 s window after a round close during which a disconnected player may come back (ADR 0002 §6). */
  async setReopenDeadline(pin: string, round: number, durationMs: number): Promise<void> {
    const endTime = Date.now() + durationMs;
    await this.client.set(this.reopenDeadlineKey(pin, round), endTime.toString(), 'PX', durationMs);
  }

  async getReopenDeadline(pin: string, round: number): Promise<number> {
    const value = await this.client.get(this.reopenDeadlineKey(pin, round));
    return value ? toInt(value, 0) : 0;
  }

  async isReopenWindowOpen(pin: string, round: number): Promise<boolean> {
    const endTime = await this.getReopenDeadline(pin, round);
    return endTime > Date.now();
  }

  // ========== VALIDATION DEADLINE (T-031) ==========
  /**
   * Stores the 20 s peer-validation deadline (epoch ms) with a PX TTL equal to the remaining time, so
   * the server timer can be re-armed from Redis after a process restart (ADR 0002 section 7).
   */
  async setValidationDeadline(pin: string, round: number, durationMs: number): Promise<void> {
    const endTime = Date.now() + durationMs;
    await this.client
      .set(this.validationDeadlineKey(pin, round), endTime.toString(), 'PX', durationMs);
  }

  /** The stored validation deadline (epoch ms), or 0 when none was set / it has expired. */
  async getValidationDeadline(pin: string, round: number): Promise<number> {
    const value = await this.client.get(this.validationDeadlineKey(pin, round));
    return value ? toInt(value, 0) : 0;
  }

  /**
   * Stores the corrector->target assignment map for a validation round (JSON). No validation timeout
   * anymore (ADR 0002 v4): the assignment lives for the whole game TTL, not 20 s.
   */
  async setValidationAssignments(
    pin: string,
    round: number,
    assignments: Array<{ correctorId: string; targetId: string }>,
  ): Promise<void> {
    const map: Record<string, string> = {};
    for (const a of assignments) map[a.correctorId] = a.targetId;
    await this.client.set(
      this.validationAssignmentsKey(pin, round),
      JSON.stringify(map),
      'EX',
      PETIT_BAC_TTL_SECONDS,
    );
  }

  /** Returns the target player id assigned to `correctorId`, or null. */
  async getValidationAssignment(pin: string, round: number, correctorId: string): Promise<string | null> {
    const data = await this.client.get(this.validationAssignmentsKey(pin, round));
    if (!data) return null;
    const map = JSON.parse(data) as Record<string, string>;
    return map[correctorId] ?? null;
  }

  /** Stores the last round result payload for reconnect restore. */
  async setLastRoundResult(pin: string, payload: unknown): Promise<void> {
    await this.client.set(this.lastRoundResultKey(pin), JSON.stringify(payload), 'EX', PETIT_BAC_TTL_SECONDS);
  }
  async getLastRoundResult(pin: string): Promise<unknown | null> {
    const data = await this.client.get(this.lastRoundResultKey(pin));
    return data ? JSON.parse(data) : null;
  }

  // ========== LETTER DRAW ==========
  /** Atomic draw without repetition. Returns the drawn letter, or null when the game is gone. */
  async drawLetter(pin: string): Promise<{ result: DrawLetterResult; letter: string | null }> {
    const result = await this.client.eval(DRAW_LETTER_SCRIPT, 1, this.stateKey(pin), PETIT_BAC_ALPHABET);
    if (result === 'GAME_NOT_FOUND') return { result: 'GAME_NOT_FOUND', letter: null };
    if (result === 'LETTERS_EXHAUSTED') return { result: 'LETTERS_EXHAUSTED', letter: null };
    return { result: 'OK', letter: String(result) };
  }

  // ========== SCORES ==========
  /**
   * Applies the points of a round in one MULTI transaction. Scoring happens after the peer
   * validation (ADR 0002 section 6), never at round close.
   */
  async applyRoundScores(
    pin: string,
    scores: Array<{ playerId: string; points: number }>,
  ): Promise<void> {
    if (scores.length === 0) return;
    const transaction = this.client.multi();
    for (const entry of scores) {
      transaction.zincrby(this.scoresKey(pin), entry.points, entry.playerId);
    }
    transaction.expire(this.scoresKey(pin), PETIT_BAC_TTL_SECONDS);
    await transaction.exec();
  }

  // ========== LEADERBOARD ==========
  async getLeaderboard(
    pin: string,
    limit?: number,
  ): Promise<Array<{ playerId: string; score: number; rank: number }>> {
    const stop = limit && limit > 0 ? limit - 1 : -1;
    const results = await this.client.zrevrange(this.scoresKey(pin), 0, stop, 'WITHSCORES');

    const leaderboard: Array<{ playerId: string; score: number; rank: number }> = [];
    for (let i = 0; i + 1 < results.length; i += 2) {
      leaderboard.push({
        playerId: results[i],
        score: toInt(results[i + 1], 0),
        rank: Math.floor(i / 2) + 1,
      });
    }
    return leaderboard;
  }

  // ========== CLEANUP ==========
  /** Deletes every key of the game in one pipelined call (no per-player round trip, D-025). */
  async deleteGame(pin: string): Promise<void> {
    const state = await this.getState(pin);
    const roundCount = state?.roundCount ?? 0;

    const playerIds = await this.getPlayerIds(pin);
    const hostToken = await this.getHostToken(pin);

    // One pipelined read for every player token, then a single DEL (D-025: no per-player round trip).
    const lookups = this.client.pipeline();
    for (const playerId of playerIds) {
      lookups.get(this.playerTokenKey(pin, playerId));
    }
    const lookupResults = await lookups.exec();
    const tokens = unwrapPipeline(lookupResults).filter((t): t is string => typeof t === 'string');

    const keys = [
      this.stateKey(pin),
      this.playersKey(pin),
      this.scoresKey(pin),
      this.connectedKey(pin),
      this.nicknamesKey(pin),
      this.hostTokenKey(pin),
      this.deadlineKey(pin),
    ];
    if (hostToken) keys.push(this.tokenIndexKey(hostToken));
    for (const token of tokens) keys.push(this.tokenIndexKey(token));
    for (const playerId of playerIds) {
      keys.push(this.playerTokenKey(pin, playerId));
    }
    for (let round = 0; round < roundCount; round++) {
      keys.push(this.answersKey(pin, round));
      keys.push(this.correctionsKey(pin, round));
      keys.push(this.reopenDeadlineKey(pin, round));
      keys.push(this.validationDeadlineKey(pin, round));
      keys.push(this.validationAssignmentsKey(pin, round));
      keys.push(this.scoredKey(pin, round));
    }

    await this.client.del(...keys);
    this.logger.log(`Petit Bac ${pin} cleaned up from Redis`);
  }
}

function toInt(value: string | null | undefined, fallback: number): number {
  if (value === null || value === undefined || value === '') return fallback;
  const parsed = parseInt(value, 10);
  return Number.isNaN(parsed) ? fallback : parsed;
}

function parseJsonArray(value: string | null | undefined): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? (parsed as string[]) : [];
  } catch {
    return [];
  }
}

/** Unwraps an ioredis pipeline result, throwing the first command error instead of swallowing it. */
function unwrapPipeline(results: Array<[Error | null, unknown]> | null): unknown[] {
  if (!results) {
    throw new Error('Redis pipeline was aborted');
  }
  return results.map(([error, value]) => {
    if (error) throw error;
    return value;
  });
}