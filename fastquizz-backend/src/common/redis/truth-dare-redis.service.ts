import { Injectable, OnModuleInit, OnModuleDestroy, Logger } from '@nestjs/common';
import Redis from 'ioredis';
import { ConfigService } from '@nestjs/config';
import { TruthDareCategory, TruthDareChallengeType } from '../../modules/truth-dare/truth-dare-content';

/** Live status stored in Redis (docs/truth-dare.md section 7). */
export type TruthDareStatusValue = 'LOBBY' | 'PLAYING' | 'FINISHED' | 'ABANDONED';
/** Persistent turn phase (COMPLETED / PASSED / NEXT_TURN are transient, handled in one transition). */
export type TruthDareTurnPhase = 'CHOOSING' | 'CHALLENGE';

export interface TruthDareState {
  status: TruthDareStatusValue;
  turnIndex: number;
  turnCount: number;
  activePlayerId: string | null;
  turnPhase: TruthDareTurnPhase;
  deadline: number; // epoch ms, 0 when no turn timer is running
  minPlayers: number;
  maxPlayers: number;
  turnDurationSec: number;
  maxIntensity: number;
  categories: TruthDareCategory[];
  jokersPerPlayer: number;
}

export interface CreateTruthDareInput {
  minPlayers: number;
  maxPlayers: number;
  turnCount: number;
  turnDurationSec: number;
  maxIntensity: number;
  categories: TruthDareCategory[];
  jokersPerPlayer: number;
  hostToken: string;
  hostPlayerId?: string;
}

export interface TruthDarePlayerProfile {
  id: string;
  nickname: string;
  joinedAt: number;
}

export interface TruthDarePlayerData extends TruthDarePlayerProfile {
  connected: boolean;
  jokers: number;
}

export type AddPlayerResult =
  | 'OK'
  | 'GAME_NOT_FOUND'
  | 'GAME_ALREADY_STARTED'
  | 'ROOM_FULL'
  | 'NICKNAME_TAKEN';

export interface StateExpectation {
  status: TruthDareStatusValue | 'NOT_FINISHED';
  turnIndex?: number;
}

export type StateUpdates = Partial<
  Record<
    'status' | 'turnIndex' | 'activePlayerId' | 'turnPhase' | 'deadline',
    string | number | null
  >
>;

export const TRUTH_DARE_TTL_SECONDS = 86400; // 24 hours
const DEFAULT_MAX_PLAYERS = 8;

// ========== LUA SCRIPTS (atomic multi-key operations) ==========

/** Atomic join: status/capacity/nickname checks then profile + connected + jokers init. */
const ADD_PLAYER_SCRIPT = `
local status = redis.call('HGET', KEYS[1], 'status')
if not status then return 'GAME_NOT_FOUND' end
if status ~= 'LOBBY' then return 'GAME_ALREADY_STARTED' end
local maxPlayers = tonumber(redis.call('HGET', KEYS[1], 'maxPlayers')) or tonumber(ARGV[6])
if redis.call('HLEN', KEYS[3]) >= maxPlayers then return 'ROOM_FULL' end
if redis.call('HSETNX', KEYS[2], ARGV[1], ARGV[2]) == 0 then return 'NICKNAME_TAKEN' end
redis.call('HSET', KEYS[3], ARGV[2], ARGV[3])
redis.call('HSET', KEYS[4], ARGV[2], '1')
redis.call('HSET', KEYS[5], ARGV[2], ARGV[5])
for i = 1, 5 do redis.call('EXPIRE', KEYS[i], ARGV[4]) end
return 'OK'
`;

/** Compare-and-set on the state hash (prevents double start / double turn transition). */
const COMPARE_AND_SET_STATE_SCRIPT = `
local status = redis.call('HGET', KEYS[1], 'status')
if not status then return 0 end
if ARGV[1] == 'NOT_FINISHED' then
  if status == 'FINISHED' then return 0 end
elseif status ~= ARGV[1] then
  return 0
end
if ARGV[2] ~= '' and redis.call('HGET', KEYS[1], 'turnIndex') ~= ARGV[2] then return 0 end
for i = 3, #ARGV, 2 do redis.call('HSET', KEYS[1], ARGV[i], ARGV[i + 1]) end
return 1
`;

/** Consume one joker atomically: only if the player still has one left. */
const CONSUME_JOKER_SCRIPT = `
local left = tonumber(redis.call('HGET', KEYS[1], ARGV[1]))
if not left or left <= 0 then return 0 end
redis.call('HINCRBY', KEYS[1], ARGV[1], -1)
return 1
`;

/** Sets the connected flag only if the player still exists. */
const SET_CONNECTED_SCRIPT = `
if redis.call('HEXISTS', KEYS[1], ARGV[1]) == 0 then return 0 end
redis.call('HSET', KEYS[2], ARGV[1], ARGV[2])
return 1
`;

@Injectable()
export class TruthDareRedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TruthDareRedisService.name);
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

  // ========== KEY GENERATORS (docs/truth-dare.md section 10) ==========
  private stateKey(pin: string): string {
    return `td:${pin}:state`;
  }
  private playersKey(pin: string): string {
    return `td:${pin}:players`;
  }
  private connectedKey(pin: string): string {
    return `td:${pin}:connected`;
  }
  private nicknamesKey(pin: string): string {
    return `td:${pin}:nicknames`;
  }
  private jokersKey(pin: string): string {
    return `td:${pin}:jokers`;
  }
  private hostTokenKey(pin: string): string {
    return `td:${pin}:host_token`;
  }
  private playerTokenKey(pin: string, playerId: string): string {
    return `td:${pin}:player_token:${playerId}`;
  }
  private tokenIndexKey(token: string): string {
    return `td:token:${token}`;
  }
  private deckKey(pin: string, type: TruthDareChallengeType): string {
    return `td:${pin}:deck:${type}`;
  }
  private lastCategoryKey(pin: string): string {
    return `td:${pin}:last_category`;
  }

  // ========== GAME STATE ==========
  async createGame(pin: string, input: CreateTruthDareInput): Promise<void> {
    const pipeline = this.client.multi();
    pipeline.hset(this.stateKey(pin), {
      status: 'LOBBY',
      turnIndex: '-1',
      turnCount: input.turnCount.toString(),
      activePlayerId: '',
      turnPhase: 'CHOOSING',
      deadline: '0',
      minPlayers: input.minPlayers.toString(),
      maxPlayers: input.maxPlayers.toString(),
      turnDurationSec: input.turnDurationSec.toString(),
      maxIntensity: input.maxIntensity.toString(),
      categories: JSON.stringify(input.categories),
      jokersPerPlayer: input.jokersPerPlayer.toString(),
    });
    pipeline.expire(this.stateKey(pin), TRUTH_DARE_TTL_SECONDS);
    pipeline.set(this.hostTokenKey(pin), input.hostToken, 'EX', TRUTH_DARE_TTL_SECONDS);
    pipeline.set(
      this.tokenIndexKey(input.hostToken),
      JSON.stringify({ pin, playerId: input.hostPlayerId }),
      'EX',
      TRUTH_DARE_TTL_SECONDS,
    );
    await pipeline.exec();
    this.logger.log(`Truth or Dare state created for PIN: ${pin}`);
  }

  async getState(pin: string): Promise<TruthDareState | null> {
    const data = await this.client.hgetall(this.stateKey(pin));
    if (!data || Object.keys(data).length === 0) return null;
    return {
      status: data.status as TruthDareStatusValue,
      turnIndex: toInt(data.turnIndex, -1),
      turnCount: toInt(data.turnCount, 0),
      activePlayerId: data.activePlayerId ? data.activePlayerId : null,
      turnPhase: (data.turnPhase as TruthDareTurnPhase) ?? 'CHOOSING',
      deadline: toInt(data.deadline, 0),
      minPlayers: toInt(data.minPlayers, 2),
      maxPlayers: toInt(data.maxPlayers, DEFAULT_MAX_PLAYERS),
      turnDurationSec: toInt(data.turnDurationSec, 60),
      maxIntensity: toInt(data.maxIntensity, 1),
      categories: parseJsonArray(data.categories) as TruthDareCategory[],
      jokersPerPlayer: toInt(data.jokersPerPlayer, 1),
    };
  }

  async compareAndSetState(
    pin: string,
    expected: StateExpectation,
    updates: StateUpdates,
  ): Promise<boolean> {
    const fieldValues: string[] = [];
    for (const [field, value] of Object.entries(updates)) {
      if (value !== undefined) fieldValues.push(field, value === null ? '' : String(value));
    }
    const result = await this.client.eval(
      COMPARE_AND_SET_STATE_SCRIPT,
      1,
      this.stateKey(pin),
      expected.status,
      expected.turnIndex === undefined ? '' : String(expected.turnIndex),
      ...fieldValues,
    );
    return Number(result) === 1;
  }

  // ========== HOST TOKEN ==========
  async getHostToken(pin: string): Promise<string | null> {
    return this.client.get(this.hostTokenKey(pin));
  }

  async getHostTokenData(hostToken: string): Promise<{ pin: string; playerId?: string } | null> {
    const data = await this.client.get(this.tokenIndexKey(hostToken));
    if (!data) return null;
    return JSON.parse(data) as { pin: string; playerId?: string };
  }

  // ========== PLAYERS ==========
  async addPlayer(
    pin: string,
    profile: TruthDarePlayerProfile,
    nicknameKey: string,
    jokersPerPlayer: number,
  ): Promise<AddPlayerResult> {
    const result = await this.client.eval(
      ADD_PLAYER_SCRIPT,
      5,
      this.stateKey(pin),
      this.nicknamesKey(pin),
      this.playersKey(pin),
      this.connectedKey(pin),
      this.jokersKey(pin),
      nicknameKey,
      profile.id,
      JSON.stringify(profile),
      TRUTH_DARE_TTL_SECONDS,
      String(jokersPerPlayer),
      String(DEFAULT_MAX_PLAYERS),
    );
    return result as AddPlayerResult;
  }

  async getAllPlayers(pin: string): Promise<TruthDarePlayerData[]> {
    const results = await this.client
      .pipeline()
      .hgetall(this.playersKey(pin))
      .hgetall(this.connectedKey(pin))
      .hgetall(this.jokersKey(pin))
      .exec();
    const [profiles, connected, jokers] = unwrapPipeline(results) as [
      Record<string, string> | null,
      Record<string, string> | null,
      Record<string, string> | null,
    ];
    return Object.values(profiles ?? {})
      .map((json) => JSON.parse(json) as TruthDarePlayerProfile)
      .map((profile) => ({
        ...profile,
        connected: connected?.[profile.id] === '1',
        jokers: toInt(jokers?.[profile.id], 0),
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

  async getPlayerIds(pin: string): Promise<string[]> {
    return (await this.client.hkeys(this.playersKey(pin))) ?? [];
  }

  async getPlayerCount(pin: string): Promise<number> {
    return this.client.hlen(this.playersKey(pin));
  }

  /** Atomically consumes one joker; returns false when the player has none left. */
  async consumeJoker(pin: string, playerId: string): Promise<boolean> {
    const result = await this.client.eval(CONSUME_JOKER_SCRIPT, 1, this.jokersKey(pin), playerId);
    return Number(result) === 1;
  }

  async getJokers(pin: string, playerId: string): Promise<number> {
    return toInt(await this.client.hget(this.jokersKey(pin), playerId), 0);
  }

  // ========== PLAYER TOKEN (RECONNECTION) ==========
  async savePlayerToken(token: string, pin: string, playerId: string): Promise<void> {
    const pipeline = this.client.pipeline();
    pipeline.set(this.tokenIndexKey(token), JSON.stringify({ pin, playerId }), 'EX', TRUTH_DARE_TTL_SECONDS);
    pipeline.set(this.playerTokenKey(pin, playerId), token, 'EX', TRUTH_DARE_TTL_SECONDS);
    await pipeline.exec();
  }

  async getPlayerTokenData(token: string): Promise<{ pin: string; playerId: string } | null> {
    const data = await this.client.get(this.tokenIndexKey(token));
    if (!data) return null;
    return JSON.parse(data) as { pin: string; playerId: string };
  }

  // ========== DECK (server-only draw) ==========
  /** Loads the shuffled draw deck of one type (list of challenge ids). */
  async setDeck(pin: string, type: TruthDareChallengeType, challengeIds: string[]): Promise<void> {
    const key = this.deckKey(pin, type);
    const pipeline = this.client.multi();
    pipeline.del(key);
    if (challengeIds.length > 0) pipeline.rpush(key, ...challengeIds);
    pipeline.expire(key, TRUTH_DARE_TTL_SECONDS);
    await pipeline.exec();
  }

  /** Pops the next challenge id of a type, or null when the deck is exhausted (RPOP). */
  async drawFromDeck(pin: string, type: TruthDareChallengeType): Promise<string | null> {
    return this.client.rpop(this.deckKey(pin, type));
  }

  /** Pushes a challenge id back to the head of the deck (drawn last, since draw pops the tail). */
  async pushToDeck(pin: string, type: TruthDareChallengeType, challengeId: string): Promise<void> {
    await this.client.lpush(this.deckKey(pin, type), challengeId);
  }

  /** Number of remaining challenge ids of a type. */
  async deckLength(pin: string, type: TruthDareChallengeType): Promise<number> {
    return this.client.llen(this.deckKey(pin, type));
  }

  async getLastCategory(pin: string): Promise<string | null> {
    return this.client.get(this.lastCategoryKey(pin));
  }

  async setLastCategory(pin: string, category: string): Promise<void> {
    await this.client.set(this.lastCategoryKey(pin), category, 'EX', TRUTH_DARE_TTL_SECONDS);
  }

  // ========== CLEANUP ==========
  /** Deletes every key of the game in one pipelined call. */
  async deleteGame(pin: string): Promise<void> {
    const playerIds = await this.getPlayerIds(pin);
    const hostToken = await this.getHostToken(pin);

    const lookups = this.client.pipeline();
    for (const playerId of playerIds) lookups.get(this.playerTokenKey(pin, playerId));
    const lookupResults = await lookups.exec();
    const tokens = unwrapPipeline(lookupResults).filter((t): t is string => typeof t === 'string');

    const keys = [
      this.stateKey(pin),
      this.playersKey(pin),
      this.connectedKey(pin),
      this.nicknamesKey(pin),
      this.jokersKey(pin),
      this.hostTokenKey(pin),
      this.lastCategoryKey(pin),
      this.deckKey(pin, 'ACTION'),
      this.deckKey(pin, 'VERITE'),
    ];
    if (hostToken) keys.push(this.tokenIndexKey(hostToken));
    for (const token of tokens) keys.push(this.tokenIndexKey(token));
    for (const playerId of playerIds) keys.push(this.playerTokenKey(pin, playerId));

    await this.client.del(...keys);
    this.logger.log(`Truth or Dare ${pin} cleaned up from Redis`);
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

function unwrapPipeline(results: Array<[Error | null, unknown]> | null): unknown[] {
  if (!results) throw new Error('Redis pipeline was aborted');
  return results.map(([error, value]) => {
    if (error) throw error;
    return value;
  });
}