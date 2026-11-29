import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import {
  PetitBacLeaderboardEntry,
  PetitBacResultsResponse,
} from './dto/petit-bac-results.dto';

import type { FinishedGameSnapshot } from './dto/petit-bac-results.dto';
export type { FinishedGameSnapshot };
import { PODIUM_SIZE } from './petit-bac-rules';

/**
 * Durable trace of finished Petit Bac games (T-032, ADR 0002 section 10).
 *
 * Writes: one Prisma transaction per game, triggered once when the game reaches FINISHED.
 * The `status = FINISHED` compare-and-set is performed inside the transaction, so a redelivered
 * `pb:game_finished` finds the row already FINISHED and leaves everything untouched.
 * Reads: read-only and idempotent, PostgreSQL only (never joins the Redis live state).
 */
@Injectable()
export class PetitBacResultService {
  private readonly logger = new Logger(PetitBacResultService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Persists a finished game exactly once: the game row (status FINISHED, endedAt, usedLetters),
   * every player (persisted nickname + total score), every round (letter, startedAt, endedAt,
   * endReason) and every answer (text, isCorrect, points, isDuplicate).
   *
   * A write failure is logged only: the podium was already broadcast, so players already have
   * their results and no `INTERNAL_ERROR` is sent to them.
   */
  async persistFinishedGame(pin: string, snapshot: FinishedGameSnapshot): Promise<void> {
    const finishedAt = new Date();
    try {
      await this.prisma.$transaction(async (tx) => {
        // Compare-and-set on the status: only the first caller persists the row.
        const game = await tx.petitBacGame.update({
          where: { pin, status: { not: 'FINISHED' } },
          data: { status: 'FINISHED', endedAt: finishedAt, usedLetters: snapshot.usedLetters },
        });

        for (const player of snapshot.players) {
          await tx.petitBacPlayer.create({
            data: {
              id: player.playerId,
              gameId: game.id,
              nickname: player.nickname,
              score: player.score,
            },
          });
        }

        for (const round of snapshot.rounds) {
          await tx.petitBacRound.create({
            data: {
              gameId: game.id,
              roundIndex: round.roundIndex,
              letter: round.letter,
              startedAt: round.startedAt,
              endedAt: round.endedAt,
              endReason: round.endReason,
              answers: {
                create: round.answers.map((answer) => ({
                  playerId: answer.playerId,
                  categoryId: answer.categoryId,
                  text: answer.text,
                  isCorrect: answer.isCorrect,
                  points: answer.points,
                  isDuplicate: answer.isDuplicate,
                })),
              },
            },
          });
        }

        return game;
      });

      this.logger.log(`Petit Bac game persisted in PostgreSQL: ${pin}`);
    } catch (error) {
      if ((error as { code?: string }).code === 'P2025') {
        // Another caller (or a redelivered pb:game_finished) won the compare-and-set first:
        // the row is already FINISHED or was already persisted. Idempotent — nothing to do.
        this.logger.debug(`Petit Bac game already persisted: ${pin}`);
        return;
      }
      this.logger.error(
        `Petit Bac durable write failed for ${pin}: ${describeError(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      // Players already received pb:game_finished: nothing is broadcast on write failure.
    }
  }

  /**
   * Public read of a finished game. An unknown pin and a running game both return null: the
   * controller answers 404 in both cases, so the endpoint never leaks the existence of a game
   * (ADR 0002 section 10). Read-only and idempotent.
   */
  async getResults(pin: string): Promise<PetitBacResultsResponse | null> {
    const game = await this.prisma.petitBacGame.findUnique({
      where: { pin },
      include: {
        players: true,
        rounds: {
          orderBy: { roundIndex: 'asc' },
          include: { answers: true },
        },
      },
    });

    if (!game || game.status !== 'FINISHED') return null;

    const leaderboard = this.buildLeaderboard(game.players);

    return {
      pin: game.pin,
      status: 'FINISHED',
      endedAt: game.endedAt!,
      roundCount: game.roundCount,
      categories: (game.categories ?? []) as string[],
      podium: leaderboard.slice(0, PODIUM_SIZE),
      leaderboard,
      rounds: game.rounds.map((round) => ({
        roundIndex: round.roundIndex,
        letter: round.letter,
        startedAt: round.startedAt,
        endedAt: round.endedAt,
        endReason: round.endReason,
        answers: round.answers.map((answer) => ({
          playerId: answer.playerId,
          categoryId: answer.categoryId,
          text: answer.text,
          isCorrect: answer.isCorrect,
          points: answer.points,
          isDuplicate: answer.isDuplicate,
        })),
      })),
    };
  }

  /** Standard competition ranking: equal scores share a rank, the next rank skips (ex-aequo). */
  private buildLeaderboard(
    players: Array<{ id: string; nickname: string; score: number }>,
  ): PetitBacLeaderboardEntry[] {
    const ordered = [...players].sort(
      (a, b) => b.score - a.score || a.nickname.localeCompare(b.nickname),
    );

    const leaderboard: PetitBacLeaderboardEntry[] = [];
    let rank = 0;
    let previousScore: number | null = null;
    for (const [index, player] of ordered.entries()) {
      const position = index + 1;
      if (previousScore === null || player.score !== previousScore) {
        rank = position;
      }
      previousScore = player.score;
      leaderboard.push({
        playerId: player.id,
        nickname: player.nickname,
        score: player.score,
        rank,
      });
    }
    return leaderboard;
  }
}

function describeError(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}
