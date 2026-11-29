import { PetitBacPlayerData, PetitBacState } from '../../common/redis/petit-bac-redis.service';
import type { ScoredCopy } from './petit-bac.validation';

/**
 * Public wire payloads of the Petit Bac mode (ADR 0002 section 5).
 *
 * Rule enforced here, once: no snapshot ever carries `hostToken`. The host token travels exclusively
 * in `pb:created`, a player token exclusively in `pb:joined`, and neither is ever re-sent.
 */

export interface PetitBacPublicPlayer {
  id: string;
  nickname: string;
  score: number;
  connected: boolean;
}

/** The immutable game settings, echoed on every lobby frame. */
export interface PetitBacSettings {
  roundCount: number;
  roundDurationSec: number;
  maxPlayers: number;
  categories: string[];
}

export interface PetitBacCreatedPayload {
  pin: string;
  hostToken: string;
  status: string;
  settings: PetitBacSettings;
}

export interface PetitBacJoinedPayload {
  playerId: string;
  playerToken: string;
  pin: string;
  nickname: string;
  players: PetitBacPublicPlayer[];
}

/** `pb:state` (ADR 0002 section 5): every field always present, never a token, never `pin`. */
export interface PetitBacStatePayload {
  status: string;
  roundIndex: number;
  roundCount: number;
  letter: string;
  categories: string[];
  deadline: number;
  serverTime: number;
  players: PetitBacPublicPlayer[];
}

export interface PetitBacLobbyPayload {
  pin: string;
  settings: PetitBacSettings;
  players: PetitBacPublicPlayer[];
}

export interface PetitBacRoundStartedPayload {
  roundIndex: number;
  roundCount: number;
  letter: string;
  categories: string[];
  durationSec: number;
  roundStartTime: number;
  serverTime: number;
}

/** One per-category verdict of a player for a round (ADR 0002 section 5, `pb:round_result`). */
export interface PetitBacRoundResultAnswer {
  categoryId: string;
  text: string;
  isCorrect: boolean | null;
  points: number;
  isDuplicate: boolean;
}

export interface PetitBacRoundResultLine {
  playerId: string;
  nickname: string;
  /** Cumulative score after the round. */
  total: number;
  /** Points earned for this round only. */
  points: number;
  invalidated: boolean;
  answers: PetitBacRoundResultAnswer[];
}

export interface PetitBacRoundResultPayload {
  roundIndex: number;
  letter: string;
  lines: PetitBacRoundResultLine[];
  leaderboard: Array<{ playerId: string; score: number; rank: number }>;
}

function toPublicPlayer(player: PetitBacPlayerData): PetitBacPublicPlayer {
  return {
    id: player.id,
    nickname: player.nickname,
    score: player.score,
    connected: player.connected,
  };
}

function toSettings(state: PetitBacState): PetitBacSettings {
  return {
    roundCount: state.roundCount,
    roundDurationSec: state.roundDurationSec,
    maxPlayers: state.maxPlayers,
    categories: state.categories,
  };
}

function toPlayers(players: PetitBacPlayerData[]): PetitBacPublicPlayer[] {
  return players.map(toPublicPlayer);
}

export function buildCreatedPayload(pin: string, hostToken: string, state: PetitBacState): PetitBacCreatedPayload {
  return { pin, hostToken, status: state.status, settings: toSettings(state) };
}

export function buildJoinedPayload(
  pin: string,
  playerId: string,
  playerToken: string,
  nickname: string,
  players: PetitBacPlayerData[],
): PetitBacJoinedPayload {
  return { playerId, playerToken, pin, nickname, players: toPlayers(players) };
}

export function buildLobbyPayload(pin: string, state: PetitBacState, players: PetitBacPlayerData[]): PetitBacLobbyPayload {
  return { pin, settings: toSettings(state), players: toPlayers(players) };
}

export function buildStatePayload(state: PetitBacState, players: PetitBacPlayerData[]): PetitBacStatePayload {
  return {
    status: state.status,
    roundIndex: state.roundIndex,
    roundCount: state.roundCount,
    letter: state.letter,
    categories: state.categories,
    deadline: state.deadline,
    serverTime: Date.now(),
    players: toPlayers(players),
  };
}

export function buildRoundStartedPayload(
  state: PetitBacState,
  letter: string,
  roundIndex = 0,
): PetitBacRoundStartedPayload {
  const roundStartTime = Date.now();
  return {
    roundIndex,
    roundCount: state.roundCount,
    letter,
    categories: state.categories,
    durationSec: state.roundDurationSec,
    roundStartTime,
    serverTime: roundStartTime,
  };
}

/**
 * `pb:round_result` (ADR 0002 section 5): one line per player with the per-category verdicts, the
 * round points, the cumulative total and the invalidation flag, plus the leaderboard. `scored` comes
 * from `computePoints`; `players` carries the nicknames and the cumulative scores (read after the
 * scores were applied).
 */
export function buildRoundResultPayload(
  roundIndex: number,
  letter: string,
  scored: ScoredCopy[],
  players: PetitBacPlayerData[],
  leaderboard: Array<{ playerId: string; score: number; rank: number }>,
): PetitBacRoundResultPayload {
  const byId = new Map(players.map((player) => [player.id, player]));
  const lines: PetitBacRoundResultLine[] = scored.map((copy) => {
    const player = byId.get(copy.playerId);
    return {
      playerId: copy.playerId,
      nickname: player?.nickname ?? '',
      total: player?.score ?? 0,
      points: copy.total,
      invalidated: copy.invalidated,
      answers: copy.answers,
    };
  });
  return { roundIndex, letter, lines, leaderboard };
}