import { IsString, Matches } from 'class-validator';
import { Transform } from 'class-transformer';

/** ADR 0002 section 1: `^[A-Z0-9]{6,8}$`. The endpoint trims and upper-cases the pin server-side. */
const PIN_PATTERN = /^[A-Z0-9]{6,8}$/;

export class PetitBacResultsParamsDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsString()
  @Matches(PIN_PATTERN, { message: 'pin must be 6 to 8 uppercase letters or digits' })
  pin: string;
}

/** One per-category answer of a player for a round (durable values, no token). */
export interface PetitBacAnswerResponse {
  playerId: string;
  categoryId: string;
  text: string;
  isCorrect: boolean | null;
  points: number;
  isDuplicate: boolean;
}

/** One round of a finished game. */
export interface PetitBacRoundResponse {
  roundIndex: number;
  letter: string;
  startedAt: Date;
  endedAt: Date | null;
  endReason: string | null;
  answers: PetitBacAnswerResponse[];
}

/** Leaderboard entry: rank with ex-aequo (standard competition ranking: 1, 1, 3...). */
export interface PetitBacLeaderboardEntry {
  playerId: string;
  nickname: string;
  score: number;
  rank: number;
}

/** Public payload of GET /api/petit-bac/:pin/results (ADR 0002 section 10). */
export interface PetitBacResultsResponse {
  pin: string;
  status: 'FINISHED';
  endedAt: Date;
  roundCount: number;
  categories: string[];
  podium: PetitBacLeaderboardEntry[];
  leaderboard: PetitBacLeaderboardEntry[];
  rounds: PetitBacRoundResponse[];
}

/** Snapshot handed by the round engine when the game reaches FINISHED (T-032). */
export interface FinishedRoundAnswer {
  playerId: string;
  categoryId: string;
  text: string;
  isCorrect: boolean | null;
  points: number;
  isDuplicate: boolean;
}

export interface FinishedRoundSnapshot {
  roundIndex: number;
  letter: string;
  startedAt: Date;
  endedAt: Date | null;
  endReason: string | null;
  answers: FinishedRoundAnswer[];
}

export interface FinishedGameSnapshot {
  pin: string;
  finishedAt: Date;
  usedLetters: string[];
  players: Array<{ playerId: string; nickname: string; score: number }>;
  rounds: FinishedRoundSnapshot[];
}
