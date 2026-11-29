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
