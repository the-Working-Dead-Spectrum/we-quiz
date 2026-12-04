import RedisMock = require('ioredis-mock');
import { ConfigService } from '@nestjs/config';
import { PetitBacRedisService } from '../../common/redis/petit-bac-redis.service';
import { PetitBacRoundEngine } from './petit-bac.round-engine';

/**
 * T-032: the engine hands a finished-game snapshot to the result service when the game reaches
 * FINISHED, exactly once (compare-and-set guarded). Redis, no socket, no Prisma.
 */
describe('PetitBacRoundEngine durable write hook (T-032)', () => {
  const PIN = 'ABC123';
  let client: InstanceType<typeof RedisMock>;
  let redis: PetitBacRedisService;
  let engine: PetitBacRoundEngine;
  let snapshots: Array<{
    roundsCount: number;
    playerScores: Array<{ nickname: string; score: number }>;
  }>;

  beforeEach(async () => {
    client = new RedisMock();
    await client.flushall();
    redis = new PetitBacRedisService({ get: () => undefined } as unknown as ConfigService);
    (redis as unknown as { client: unknown }).client = client;
    engine = new PetitBacRoundEngine(redis);
    snapshots = [];
    engine.setFinishedHandler(async (_pin, snapshot) => {
      snapshots.push({
        roundsCount: snapshot.rounds.length,
        playerScores: snapshot.players.map((player) => ({
          nickname: player.nickname,
          score: player.score,
        })),
      });
    });

    await redis.createGame(PIN, {
      roundCount: 2,
      roundDurationSec: 60,
      maxPlayers: 2,
      categories: ['firstName', 'country'],
      hostToken: 'host-token',
    });
    await redis.compareAndSetState(PIN, { status: 'LOBBY' }, { status: 'ROUND_ACTIVE', roundIndex: 0, letter: 'A', deadline: Date.now() + 10000 });
    await redis.compareAndSetState(PIN, { status: 'ROUND_ACTIVE', roundIndex: 0 }, { status: 'ROUND_RESULT', roundIndex: 0 });
    // A player with a score so the snapshot embeds the persisted players.
    await client.hset(`pb:${PIN}:players`, 'p1', JSON.stringify({ id: 'p1', nickname: 'Alice', joinedAt: 1 }));
    await client.zadd(`pb:${PIN}:scores`, 7, 'p1');
    await client.hset(`pb:${PIN}:connected`, 'p1', '1');
  });

  afterEach(async () => {
    await client.quit();
  });

  it('hands one snapshot per finished game, built from Redis and the round history', async () => {
    const now = Date.now();
    (engine as any).noteRoundStarted(PIN, 0, 'A');
    (engine as any).noteRoundEnded(PIN, 0, now, 'TIMEOUT');
    (engine as any).noteRoundScoredAnswers(PIN, 0, [
      { playerId: 'p1', categoryId: 'country', text: 'France', isCorrect: true, points: 10, isDuplicate: false },
    ]);

    await (engine as any).showPodium(PIN, 0);

    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]!.roundsCount).toBe(1);
    expect(snapshots[0]!.playerScores).toEqual([{ nickname: 'Alice', score: 7 }]);
    // The in-memory history is cleared after the handoff.
    expect((engine as any).roundMeta.get(PIN)).toBeUndefined();
    expect((engine as any).roundScoredAnswers.get(PIN)).toBeUndefined();
  });

  it('ignores a redelivered pb:game_finished (compare-and-set lost)', async () => {
    (engine as any).noteRoundStarted(PIN, 0, 'A');
    (engine as any).noteRoundEnded(PIN, 0, Date.now(), 'TIMEOUT');

    await (engine as any).showPodium(PIN, 0);
    await (engine as any).showPodium(PIN, 0);

    expect(snapshots).toHaveLength(1);
  });
});

/**
 * Option A (ADR 0002 v4): a corrector who disconnects during VALIDATION is dropped from the cycle and
 * the assignment is recomputed on the remaining connected players (or the round is voided if < 2 left).
 */
describe('PetitBacRoundEngine corrector disconnect (Option A, v4)', () => {
  const PIN = 'ABC123';
  let client: InstanceType<typeof RedisMock>;
  let redis: PetitBacRedisService;
  let engine: PetitBacRoundEngine;
  let sent: Array<{ playerId: string; event: string; data: any }>;
  let broadcasts: Array<{ event: string; data: any }>;

  const player = (id: string, nickname: string, joinedAt: number) => ({ id, nickname, joinedAt });

  async function seedValidation(players: Array<{ id: string; nickname: string; joinedAt: number }>) {
    await redis.createGame(PIN, {
      roundCount: 2,
      roundDurationSec: 60,
      maxPlayers: 8,
      categories: ['firstName', 'country'],
      hostToken: 'host-token',
    });
    await redis.compareAndSetState(PIN, { status: 'LOBBY' }, { status: 'ROUND_ACTIVE', roundIndex: 0, letter: 'A', deadline: Date.now() + 10000 });
    await redis.compareAndSetState(PIN, { status: 'ROUND_ACTIVE', roundIndex: 0 }, { status: 'ROUND_CLOSED' });
    await redis.compareAndSetState(PIN, { status: 'ROUND_CLOSED' }, { status: 'VALIDATION' });
    for (const p of players) {
      await client.hset(`pb:${PIN}:players`, p.id, JSON.stringify(p));
      await client.hset(`pb:${PIN}:connected`, p.id, '1');
      await client.hset(`pb:${PIN}:answers:0`, p.id, JSON.stringify({ firstName: p.nickname, country: 'France' }));
    }
  }

  beforeEach(async () => {
    client = new RedisMock();
    await client.flushall();
    redis = new PetitBacRedisService({ get: () => undefined } as unknown as ConfigService);
    (redis as unknown as { client: unknown }).client = client;
    engine = new PetitBacRoundEngine(redis);
    sent = [];
    broadcasts = [];
    engine.setBroadcaster((_pin, event, data) => broadcasts.push({ event, data }));
    engine.setPlayerSender((_pin, playerId, event, data) => sent.push({ playerId, event, data }));
  });

  afterEach(async () => {
    await client.quit();
  });

  it('recomputes the assignment on the remaining players and restarts the phase cleanly', async () => {
    const players = [player('p1', 'Alice', 1), player('p2', 'Bob', 2), player('p3', 'Carol', 3)];
    await seedValidation(players);
    // A prior correction exists (p1 corrected p2) and must be dropped on restart.
    await client.hset(`pb:${PIN}:corrections:0`, 'p1', JSON.stringify({ firstName: true, country: true }));

    await engine.onValidationDisconnect(PIN, 0, 'p2');

    const state = await redis.getState(PIN);
    expect(state?.status).toBe('VALIDATION');
    // Corrections cleared, new assignment persisted (p1<->p3, p2 excluded).
    expect(await redis.getCorrections(PIN, 0)).toEqual({});
    expect(await redis.getValidationAssignment(PIN, 0, 'p1')).toBe('p3');
    expect(await redis.getValidationAssignment(PIN, 0, 'p3')).toBe('p1');
    expect(await redis.getValidationAssignment(PIN, 0, 'p2')).toBeNull();
    // Every remaining corrector got a fresh copy; progress broadcast at 0/2.
    expect(sent.filter((s) => s.event === 'pb:validation_assigned').map((s) => s.playerId).sort()).toEqual(['p1', 'p3']);
    expect(broadcasts).toContainEqual({ event: 'pb:validation_progress', data: { roundIndex: 0, correctedCount: 0, totalPlayers: 2 } });
  });

  it('voids the round when fewer than 2 players remain', async () => {
    const players = [player('p1', 'Alice', 1), player('p2', 'Bob', 2)];
    await seedValidation(players);

    await engine.onValidationDisconnect(PIN, 0, 'p1');

    const state = await redis.getState(PIN);
    expect(state?.status).toBe('ROUND_RESULT');
    const leaderboard = await redis.getLeaderboard(PIN);
    expect(leaderboard.every((e) => e.score === 0)).toBe(true);
    expect(sent.filter((s) => s.event === 'pb:validation_assigned')).toHaveLength(0);
  });
});
