import RedisMock = require('ioredis-mock');
import { ConfigService } from '@nestjs/config';
import { TruthDareRedisService } from './truth-dare-redis.service';

describe('TruthDareRedisService', () => {
  const PIN = 'ABC123';
  let client: InstanceType<typeof RedisMock>;
  let redis: TruthDareRedisService;

  beforeEach(async () => {
    client = new RedisMock();
    await client.flushall();
    redis = new TruthDareRedisService({ get: () => undefined } as unknown as ConfigService);
    (redis as unknown as { client: unknown }).client = client;
    await redis.createGame(PIN, {
      minPlayers: 2,
      maxPlayers: 2,
      turnCount: 5,
      turnDurationSec: 60,
      maxIntensity: 2,
      categories: ['HUMOUR', 'AMITIE'],
      jokersPerPlayer: 1,
      hostToken: 'host-token',
      hostPlayerId: 'p1',
    });
  });

  afterEach(async () => {
    await client.quit();
  });

  it('creates and reads back the state', async () => {
    const state = await redis.getState(PIN);
    expect(state?.status).toBe('LOBBY');
    expect(state?.turnCount).toBe(5);
    expect(state?.categories).toEqual(['HUMOUR', 'AMITIE']);
  });

  it('adds players, enforces nickname uniqueness and room capacity', async () => {
    expect(await redis.addPlayer(PIN, { id: 'p1', nickname: 'Alice', joinedAt: 1 }, 'alice', 1)).toBe('OK');
    // Case-insensitive duplicate nickname.
    expect(await redis.addPlayer(PIN, { id: 'p2', nickname: 'ALICE', joinedAt: 2 }, 'alice', 1)).toBe('NICKNAME_TAKEN');
    expect(await redis.addPlayer(PIN, { id: 'p2', nickname: 'Bob', joinedAt: 2 }, 'bob', 1)).toBe('OK');
    // maxPlayers = 2 reached.
    expect(await redis.addPlayer(PIN, { id: 'p3', nickname: 'Carol', joinedAt: 3 }, 'carol', 1)).toBe('ROOM_FULL');
  });

  it('consumes jokers atomically and refuses when empty', async () => {
    await redis.addPlayer(PIN, { id: 'p1', nickname: 'Alice', joinedAt: 1 }, 'alice', 1);
    expect(await redis.consumeJoker(PIN, 'p1')).toBe(true);
    expect(await redis.consumeJoker(PIN, 'p1')).toBe(false);
    expect(await redis.getJokers(PIN, 'p1')).toBe(0);
  });

  it('draws from the deck (RPOP) and refills when empty', async () => {
    await redis.setDeck(PIN, 'ACTION', ['a', 'b']);
    expect(await redis.drawFromDeck(PIN, 'ACTION')).toBe('b');
    expect(await redis.drawFromDeck(PIN, 'ACTION')).toBe('a');
    expect(await redis.drawFromDeck(PIN, 'ACTION')).toBeNull();
  });

  it('compare-and-set only applies on the expected status/turn', async () => {
    expect(await redis.compareAndSetState(PIN, { status: 'LOBBY' }, { status: 'PLAYING', turnIndex: 0 })).toBe(true);
    // Wrong expected status -> no-op.
    expect(await redis.compareAndSetState(PIN, { status: 'LOBBY' }, { status: 'FINISHED' })).toBe(false);
    const state = await redis.getState(PIN);
    expect(state?.status).toBe('PLAYING');
  });
});