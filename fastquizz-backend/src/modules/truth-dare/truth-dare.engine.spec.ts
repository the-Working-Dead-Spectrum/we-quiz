import RedisMock = require('ioredis-mock');
import { ConfigService } from '@nestjs/config';
import { TruthDareRedisService } from '../../common/redis/truth-dare-redis.service';
import { TruthDareEngine } from './truth-dare.engine';
import { TruthDareError } from './truth-dare-errors';

/** End-to-end turn engine tests on a real (mocked) Redis. No socket, no Prisma. */
describe('TruthDareEngine turn flow', () => {
  const PIN = 'ABC123';
  let client: InstanceType<typeof RedisMock>;
  let redis: TruthDareRedisService;
  let engine: TruthDareEngine;
  let broadcasts: Array<{ event: string; data: any }>;

  async function seed(players: Array<{ id: string; nickname: string }>, jokersPerPlayer = 1) {
    await redis.createGame(PIN, {
      minPlayers: 2,
      maxPlayers: 8,
      turnCount: 2,
      turnDurationSec: 180,
      maxIntensity: 3,
      categories: ['HUMOUR', 'AMITIE', 'COUPLE', 'CREATIVITE', 'CONNAISSANCE', 'GROUPE'],
      jokersPerPlayer,
      hostToken: 'host-token',
      hostPlayerId: players[0]!.id,
    });
    for (const p of players) {
      await redis.addPlayer(PIN, { ...p, joinedAt: Date.now() }, p.nickname.toLowerCase(), jokersPerPlayer);
    }
  }

  beforeEach(async () => {
    client = new RedisMock();
    await client.flushall();
    redis = new TruthDareRedisService({ get: () => undefined } as unknown as ConfigService);
    (redis as unknown as { client: unknown }).client = client;
    engine = new TruthDareEngine(redis);
    broadcasts = [];
    engine.setBroadcaster((_pin, event, data) => broadcasts.push({ event, data }));
    engine.setPlayerSender(() => {});
  });

  afterEach(async () => {
    engine.dispose();
    await client.quit();
  });

  const events = () => broadcasts.map((b) => b.event);

  it('startGame designates the first player and opens turn 0 in CHOOSING', async () => {
    await seed([{ id: 'p1', nickname: 'Alice' }, { id: 'p2', nickname: 'Bob' }]);
    await engine.startGame(PIN);

    const state = await redis.getState(PIN);
    expect(state?.status).toBe('PLAYING');
    expect(state?.turnIndex).toBe(0);
    expect(state?.activePlayerId).toBe('p1');
    expect(state?.turnPhase).toBe('CHOOSING');
    expect(events()).toContain('td:turn_started');
  });

  it('choose draws a challenge and moves the turn to CHALLENGE', async () => {
    await seed([{ id: 'p1', nickname: 'Alice' }, { id: 'p2', nickname: 'Bob' }]);
    await engine.startGame(PIN);
    await engine.handleChoose(PIN, 'p1', 0, 'VERITE');

    const state = await redis.getState(PIN);
    expect(state?.turnPhase).toBe('CHALLENGE');
    const challenge = broadcasts.find((b) => b.event === 'td:challenge')?.data;
    expect(challenge.type).toBe('VERITE');
    expect(typeof challenge.content).toBe('string');
  });

  it('complete advances to the next player and turn', async () => {
    await seed([{ id: 'p1', nickname: 'Alice' }, { id: 'p2', nickname: 'Bob' }]);
    await engine.startGame(PIN);
    await engine.handleComplete(PIN, 'p1', 0);

    const state = await redis.getState(PIN);
    expect(state?.turnIndex).toBe(1);
    expect(state?.activePlayerId).toBe('p2');
    expect(state?.turnPhase).toBe('CHOOSING');
    expect(events()).toContain('td:turn_completed');
  });

  it('pass consumes one joker and advances with outcome PASSED', async () => {
    await seed([{ id: 'p1', nickname: 'Alice' }, { id: 'p2', nickname: 'Bob' }], 1);
    await engine.startGame(PIN);
    await engine.handlePass(PIN, 'p1', 0);

    expect(await redis.getJokers(PIN, 'p1')).toBe(0);
    const done = broadcasts.find((b) => b.event === 'td:turn_completed')?.data;
    expect(done.outcome).toBe('PASSED');
  });

  it('pass without joker throws NO_JOKER_LEFT', async () => {
    await seed([{ id: 'p1', nickname: 'Alice' }, { id: 'p2', nickname: 'Bob' }], 0);
    await engine.startGame(PIN);
    await expect(engine.handlePass(PIN, 'p1', 0)).rejects.toBeInstanceOf(TruthDareError);
  });

  it('a non-active player cannot choose (NOT_YOUR_TURN)', async () => {
    await seed([{ id: 'p1', nickname: 'Alice' }, { id: 'p2', nickname: 'Bob' }]);
    await engine.startGame(PIN);
    await expect(engine.handleChoose(PIN, 'p2', 0, 'ACTION')).rejects.toBeInstanceOf(TruthDareError);
  });

  it('finishes the game after the last turn', async () => {
    await seed([{ id: 'p1', nickname: 'Alice' }, { id: 'p2', nickname: 'Bob' }]);
    await engine.startGame(PIN);
    await engine.handleComplete(PIN, 'p1', 0); // -> turn 1
    await engine.handleComplete(PIN, 'p2', 1); // -> FINISHED

    const state = await redis.getState(PIN);
    expect(state?.status).toBe('FINISHED');
    expect(events()).toContain('td:game_finished');
  });

  it('a disconnect of the active player skips the turn (never blocks)', async () => {
    await seed([{ id: 'p1', nickname: 'Alice' }, { id: 'p2', nickname: 'Bob' }]);
    await engine.startGame(PIN);
    await redis.setConnected(PIN, 'p1', false);
    await engine.onPlayerDisconnect(PIN, 'p1');

    const state = await redis.getState(PIN);
    expect(state?.turnIndex).toBe(1);
    expect(state?.activePlayerId).toBe('p2');
  });
});