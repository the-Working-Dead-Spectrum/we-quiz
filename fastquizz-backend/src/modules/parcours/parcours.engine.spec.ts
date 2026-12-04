import RedisMock = require('ioredis-mock');
import { ConfigService } from '@nestjs/config';
import { ParcoursRedisService } from '../../common/redis/parcours-redis.service';
import { ParcoursEngine } from './parcours.engine';
import { ParcoursError } from './parcours-errors';

describe('ParcoursEngine (Phase 1)', () => {
  const PIN = 'ABC123';
  let client: InstanceType<typeof RedisMock>;
  let redis: ParcoursRedisService;
  let engine: ParcoursEngine;
  let events: string[];

  async function seed(players: Array<{ id: string; nickname: string }>) {
    await redis.createGame(PIN, { maxPlayers: 4, turnDurationSec: 45, hostToken: 'host-token', hostPlayerId: players[0]!.id });
    for (const p of players) {
      await redis.addPlayer(PIN, { ...p, joinedAt: Date.now(), position: 1, score: 0, avatar: 'fox' }, p.nickname.toLowerCase());
    }
  }

  beforeEach(async () => {
    client = new RedisMock();
    await client.flushall();
    redis = new ParcoursRedisService({ get: () => undefined } as unknown as ConfigService);
    (redis as unknown as { client: unknown }).client = client;
    engine = new ParcoursEngine(redis);
    events = [];
    engine.setBroadcaster((_pin, event) => events.push(event));
    engine.setPlayerSender(() => {});
  });

  afterEach(async () => { engine.dispose(); await client.quit(); });

  it('start shuffles the order, opens turn 0 and designates the first player', async () => {
    await seed([{ id: 'p1', nickname: 'Alice' }, { id: 'p2', nickname: 'Bob' }]);
    await engine.startGame(PIN);

    const state = await redis.getState(PIN);
    expect(state?.status).toBe('IN_PROGRESS');
    expect(state?.turnIndex).toBe(0);
    expect(state?.order).toHaveLength(2);
    expect(state?.order).toContain(state?.currentPlayerId);
    expect(events).toContain('pc:started');
    expect(events).toContain('pc:turn_start');
  });

  it('refuses to start with fewer than 2 players', async () => {
    await seed([{ id: 'p1', nickname: 'Alice' }]);
    await expect(engine.startGame(PIN)).rejects.toBeInstanceOf(ParcoursError);
  });

  it('refuses to start a game that is not WAITING', async () => {
    await seed([{ id: 'p1', nickname: 'Alice' }, { id: 'p2', nickname: 'Bob' }]);
    await engine.startGame(PIN);
    await expect(engine.startGame(PIN)).rejects.toBeInstanceOf(ParcoursError);
  });

  it('rollDice moves only the active player, within [1..6], and flips the phase to MOVING', async () => {
    await seed([{ id: 'p1', nickname: 'Alice' }, { id: 'p2', nickname: 'Bob' }]);
    await engine.startGame(PIN);
    const before = await redis.getState(PIN);
    const activeId = before!.currentPlayerId!;
    const playersBefore = await redis.getAllPlayers(PIN);
    const from = playersBefore.find((p) => p.id === activeId)!.position;

    await engine.rollDice(PIN, activeId);

    const playersAfter = await redis.getAllPlayers(PIN);
    const moved = playersAfter.find((p) => p.id === activeId)!;
    expect(moved.position).toBeGreaterThan(from);
    expect(moved.position).toBeLessThanOrEqual(from + 6);
    // The other player is untouched.
    expect(playersAfter.find((p) => p.id !== activeId)!.position).toBe(1);
    expect((await redis.getState(PIN))!.turnPhase).toBe('MOVING');
    expect(events).toContain('pc:dice_result');
    expect(events).toContain('pc:player_moved');
  });

  it('rejects a second roll in the same turn and a roll from a non-active player', async () => {
    await seed([{ id: 'p1', nickname: 'Alice' }, { id: 'p2', nickname: 'Bob' }]);
    await engine.startGame(PIN);
    const activeId = (await redis.getState(PIN))!.currentPlayerId!;
    const otherId = activeId === 'p1' ? 'p2' : 'p1';

    await expect(engine.rollDice(PIN, otherId)).rejects.toBeInstanceOf(ParcoursError);
    await engine.rollDice(PIN, activeId);
    await expect(engine.rollDice(PIN, activeId)).rejects.toBeInstanceOf(ParcoursError);
  });

  it('finishes the game and declares the winner when a player reaches cell 40', async () => {
    await seed([{ id: 'p1', nickname: 'Alice' }, { id: 'p2', nickname: 'Bob' }]);
    await engine.startGame(PIN);
    const activeId = (await redis.getState(PIN))!.currentPlayerId!;
    await redis.setPlayerPosition(PIN, activeId, 39); // any roll 1..6 reaches 40

    await engine.rollDice(PIN, activeId);

    const state = await redis.getState(PIN);
    expect(state!.status).toBe('FINISHED');
    expect(state!.winnerId).toBe(activeId);
    expect(events).toContain('pc:game_finished');
  });
});