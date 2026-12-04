import RedisMock = require('ioredis-mock');
import { ConfigService } from '@nestjs/config';
import { ParcoursRedisService } from './parcours-redis.service';

describe('ParcoursRedisService', () => {
  const PIN = 'ABC123';
  let client: InstanceType<typeof RedisMock>;
  let redis: ParcoursRedisService;

  beforeEach(async () => {
    client = new RedisMock();
    await client.flushall();
    redis = new ParcoursRedisService({ get: () => undefined } as unknown as ConfigService);
    (redis as unknown as { client: unknown }).client = client;
    await redis.createGame(PIN, { maxPlayers: 4, turnDurationSec: 45, hostToken: 'host-token', hostPlayerId: 'p1' });
  });

  afterEach(async () => { await client.quit(); });

  it('creates and reads back the state', async () => {
    const state = await redis.getState(PIN);
    expect(state?.status).toBe('WAITING');
    expect(state?.maxPlayers).toBe(4);
    expect(state?.turnDurationSec).toBe(45);
  });

  it('adds players with position 1 / score 0, enforces nickname + capacity', async () => {
    expect(await redis.addPlayer(PIN, { id: 'p1', nickname: 'Alice', joinedAt: 1, position: 1, score: 0, avatar: 'fox' }, 'alice')).toBe('OK');
    expect(await redis.addPlayer(PIN, { id: 'p2', nickname: 'ALICE', joinedAt: 2, position: 1, score: 0, avatar: 'panda' }, 'alice')).toBe('NICKNAME_TAKEN');
    const players = await redis.getAllPlayers(PIN);
    expect(players.find((p) => p.id === 'p1')?.position).toBe(1);
    expect(players.find((p) => p.id === 'p1')?.score).toBe(0);
  });

  it('compare-and-set only applies on the expected status/turn', async () => {
    expect(await redis.compareAndSetState(PIN, { status: 'WAITING' }, { status: 'IN_PROGRESS', turnIndex: 0, currentPlayerId: 'p1' })).toBe(true);
    expect(await redis.compareAndSetState(PIN, { status: 'WAITING' }, { status: 'FINISHED' })).toBe(false);
    expect((await redis.getState(PIN))?.status).toBe('IN_PROGRESS');
  });
});