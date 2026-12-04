import { Injectable, OnModuleInit, OnModuleDestroy, Logger } from '@nestjs/common';
import Redis from 'ioredis';
import { ConfigService } from '@nestjs/config';

/** Live status (ADR 0004 section 2). */
export type ParcoursStatusValue = 'WAITING' | 'STARTING' | 'IN_PROGRESS' | 'FINISHED' | 'CANCELLED';
export type ParcoursTurnPhase =
  | 'TURN_START'
  | 'POWER_SELECTION'
  | 'DICE_ROLL'
  | 'MOVING'
  | 'RESOLVING'
  | 'WAITING_FOR_ANSWER'
  | 'WAITING_FOR_CHALLENGE'
  | 'WAITING_FOR_DUEL'
  | 'TURN_END';

export interface ParcoursState {
  status: ParcoursStatusValue;
  turnIndex: number;
  currentPlayerId: string | null;
  turnPhase: ParcoursTurnPhase;
  deadline: number;
  maxPlayers: number;
  turnDurationSec: number;
  order: string[];
  winnerId: string | null;
}

export interface CreateParcoursInput {
  maxPlayers: number;
  turnDurationSec: number;
  hostToken: string;
  hostPlayerId?: string;
}

export interface ParcoursPlayerProfile {
  id: string;
  nickname: string;
  joinedAt: number;
  position: number;
  score: number;
  avatar: string;
}

export interface ParcoursPlayerData extends ParcoursPlayerProfile {
  connected: boolean;
}

export type AddPlayerResult =
  | 'OK'
  | 'GAME_NOT_FOUND'
  | 'GAME_ALREADY_STARTED'
  | 'ROOM_FULL'
  | 'NICKNAME_TAKEN';

export interface StateExpectation {
  status: ParcoursStatusValue | 'NOT_FINISHED';
  turnIndex?: number;
}

export type StateUpdates = Partial<
  Record<
    'status' | 'turnIndex' | 'currentPlayerId' | 'turnPhase' | 'deadline' | 'order' | 'winnerId',
    string | number | null
  >
>;

export const PARCOURS_TTL_SECONDS = 86400; // 24 hours
const DEFAULT_MAX_PLAYERS = 4;
const DEFAULT_TURN_DURATION_SEC = 45;

const ADD_PLAYER_SCRIPT = `
local status = redis.call('HGET', KEYS[1], 'status')
if not status then return 'GAME_NOT_FOUND' end
if status ~= 'WAITING' then return 'GAME_ALREADY_STARTED' end
local maxPlayers = tonumber(redis.call('HGET', KEYS[1], 'maxPlayers')) or tonumber(ARGV[5])
if redis.call('HLEN', KEYS[2]) >= maxPlayers then return 'ROOM_FULL' end
if redis.call('HSETNX', KEYS[3], ARGV[1], ARGV[2]) == 0 then return 'NICKNAME_TAKEN' end
redis.call('HSET', KEYS[2], ARGV[2], ARGV[3])
redis.call('HSET', KEYS[4], ARGV[2], '1')
for i = 1, 4 do redis.call('EXPIRE', KEYS[i], ARGV[4]) end
return 'OK'
`;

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

const SET_CONNECTED_SCRIPT = `
if redis.call('HEXISTS', KEYS[1], ARGV[1]) == 0 then return 0 end
redis.call('HSET', KEYS[2], ARGV[1], ARGV[2])
return 1
`;

@Injectable()
export class ParcoursRedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ParcoursRedisService.name);
  private client: Redis;

  constructor(private configService: ConfigService) {}

  async onModuleInit() {
    const redisUrl = this.configService.get<string>('redis.url');
    if (!redisUrl) throw new Error('UPSTASH_REDIS_URL is not configured');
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

  // ========== KEY GENERATORS (ADR 0004 section 2) ==========
  private stateKey(pin: string): string {
    return `pc:${pin}:state`;
  }
  private playersKey(pin: string): string {
    return `pc:${pin}:players`;
  }
  private connectedKey(pin: string): string {
    return `pc:${pin}:connected`;
  }
  private nicknamesKey(pin: string): string {
    return `pc:${pin}:nicknames`;
  }
  private hostTokenKey(pin: string): string {
    return `pc:${pin}:host_token`;
  }
  private playerTokenKey(pin: string, playerId: string): string {
    return `pc:${pin}:player_token:${playerId}`;
  }
  private tokenIndexKey(token: string): string {
    return `pc:token:${token}`;
  }

  // ========== GAME STATE ==========
  async createGame(pin: string, input: CreateParcoursInput): Promise<void> {
    const pipeline = this.client.multi();
    pipeline.hset(this.stateKey(pin), {
      status: 'WAITING',
      turnIndex: '-1',
      currentPlayerId: '',
      turnPhase: 'TURN_START',
      deadline: '0',
      maxPlayers: input.maxPlayers.toString(),
      turnDurationSec: input.turnDurationSec.toString(),
      order: '[]',
      winnerId: '',
    });
    pipeline.expire(this.stateKey(pin), PARCOURS_TTL_SECONDS);
    pipeline.set(this.hostTokenKey(pin), input.hostToken, 'EX', PARCOURS_TTL_SECONDS);
    pipeline.set(
      this.tokenIndexKey(input.hostToken),
      JSON.stringify({ pin, playerId: input.hostPlayerId }),
      'EX',
      PARCOURS_TTL_SECONDS,
    );
    await pipeline.exec();
    this.logger.log(`Parcours state created for PIN: ${pin}`);
  }

  async getState(pin: string): Promise<ParcoursState | null> {
    const data = await this.client.hgetall(this.stateKey(pin));
    if (!data || Object.keys(data).length === 0) return null;
    return {
      status: data.status as ParcoursStatusValue,
      turnIndex: toInt(data.turnIndex, -1),
      currentPlayerId: data.currentPlayerId ? data.currentPlayerId : null,
      turnPhase: (data.turnPhase as ParcoursTurnPhase) ?? 'TURN_START',
      deadline: toInt(data.deadline, 0),
      maxPlayers: toInt(data.maxPlayers, DEFAULT_MAX_PLAYERS),
      turnDurationSec: toInt(data.turnDurationSec, DEFAULT_TURN_DURATION_SEC),
      order: parseJsonArray(data.order),
      winnerId: data.winnerId ? data.winnerId : null,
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
    profile: ParcoursPlayerProfile,
    nicknameKey: string,
  ): Promise<AddPlayerResult> {
    const result = await this.client.eval(
      ADD_PLAYER_SCRIPT,
      4,
      this.stateKey(pin),
      this.playersKey(pin),
      this.nicknamesKey(pin),
      this.connectedKey(pin),
      nicknameKey,
      profile.id,
      JSON.stringify(profile),
      PARCOURS_TTL_SECONDS,
      String(DEFAULT_MAX_PLAYERS),
    );
    return result as AddPlayerResult;
  }

  async getAllPlayers(pin: string): Promise<ParcoursPlayerData[]> {
    const results = await this.client
      .pipeline()
      .hgetall(this.playersKey(pin))
      .hgetall(this.connectedKey(pin))
      .exec();
    const [profiles, connected] = unwrapPipeline(results) as [
      Record<string, string> | null,
      Record<string, string> | null,
    ];
    return Object.values(profiles ?? {})
      .map((json) => JSON.parse(json) as ParcoursPlayerProfile)
      .map((profile) => ({
        ...profile,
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

  /**
   * Sets a player's position (server-authoritative move). Only the engine writes positions, and a turn
   * is serialized by a compare-and-set on the state, so a plain read-modify-write of the profile is safe.
   * Returns false when the player does not exist.
   */
  async setPlayerPosition(pin: string, playerId: string, position: number): Promise<boolean> {
    const key = this.playersKey(pin);
    const raw = await this.client.hget(key, playerId);
    if (!raw) return false;
    const profile = JSON.parse(raw) as ParcoursPlayerProfile;
    profile.position = position;
    await this.client.hset(key, playerId, JSON.stringify(profile));
    return true;
  }

  async getPlayerIds(pin: string): Promise<string[]> {
    return (await this.client.hkeys(this.playersKey(pin))) ?? [];
  }
  async getPlayerCount(pin: string): Promise<number> {
    return this.client.hlen(this.playersKey(pin));
  }

  // ========== PLAYER TOKEN ==========
  async savePlayerToken(token: string, pin: string, playerId: string): Promise<void> {
    const pipeline = this.client.pipeline();
    pipeline.set(this.tokenIndexKey(token), JSON.stringify({ pin, playerId }), 'EX', PARCOURS_TTL_SECONDS);
    pipeline.set(this.playerTokenKey(pin, playerId), token, 'EX', PARCOURS_TTL_SECONDS);
    await pipeline.exec();
  }
  async getPlayerTokenData(token: string): Promise<{ pin: string; playerId: string } | null> {
    const data = await this.client.get(this.tokenIndexKey(token));
    if (!data) return null;
    return JSON.parse(data) as { pin: string; playerId: string };
  }

  // ========== CLEANUP ==========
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
      this.hostTokenKey(pin),
    ];
    if (hostToken) keys.push(this.tokenIndexKey(hostToken));
    for (const token of tokens) keys.push(this.tokenIndexKey(token));
    for (const playerId of playerIds) keys.push(this.playerTokenKey(pin, playerId));

    await this.client.del(...keys);
    this.logger.log(`Parcours ${pin} cleaned up from Redis`);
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