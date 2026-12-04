import { ParcoursCell, ParcoursSettings } from './parcours-content';
import { ParcoursPlayerData, ParcoursState, ParcoursTurnPhase } from '../../common/redis/parcours-redis.service';

/**
 * Public wire payloads of the Parcours des défis mode (ADR 0004 section 4).
 *
 * Rule enforced here, once: no snapshot ever carries `hostToken` (only `pc:created`) or a player token
 * (only `pc:joined`), never the deck, never an upcoming question/challenge, never a correct answer.
 */

export interface ParcoursPublicPlayer {
  id: string;
  nickname: string;
  connected: boolean;
  position: number;
  score: number;
  avatar: string;
}

export interface ParcoursCreatedPayload {
  pin: string;
  hostToken: string;
  status: string;
  settings: ParcoursSettings;
}

export interface ParcoursJoinedPayload {
  playerId: string;
  playerToken: string;
  pin: string;
  nickname: string;
  players: ParcoursPublicPlayer[];
}

export interface ParcoursStatePayload {
  status: string;
  turnIndex: number;
  currentPlayerId: string | null;
  turnPhase: ParcoursTurnPhase;
  deadline: number;
  serverTime: number;
  players: ParcoursPublicPlayer[];
  board: ParcoursCell[];
}

export interface ParcoursLobbyPayload {
  pin: string;
  settings: ParcoursSettings;
  players: ParcoursPublicPlayer[];
}

export interface ParcoursStartedPayload {
  order: string[];
  players: ParcoursPublicPlayer[];
}

export interface ParcoursTurnStartPayload {
  turnIndex: number;
  currentPlayerId: string;
  phase: ParcoursTurnPhase;
  deadline: number;
  serverTime: number;
}

function toPublicPlayer(player: ParcoursPlayerData): ParcoursPublicPlayer {
  return {
    id: player.id,
    nickname: player.nickname,
    connected: player.connected,
    position: player.position,
    score: player.score,
    avatar: player.avatar,
  };
}

function toPlayers(players: ParcoursPlayerData[]): ParcoursPublicPlayer[] {
  return players.map(toPublicPlayer);
}

function toSettings(state: ParcoursState): ParcoursSettings {
  return { maxPlayers: state.maxPlayers, turnDurationSec: state.turnDurationSec };
}

export function buildCreatedPayload(
  pin: string,
  hostToken: string,
  state: ParcoursState,
): ParcoursCreatedPayload {
  return { pin, hostToken, status: state.status, settings: toSettings(state) };
}

export function buildJoinedPayload(
  pin: string,
  playerId: string,
  playerToken: string,
  nickname: string,
  players: ParcoursPlayerData[],
): ParcoursJoinedPayload {
  return { playerId, playerToken, pin, nickname, players: toPlayers(players) };
}

export function buildLobbyPayload(
  pin: string,
  state: ParcoursState,
  players: ParcoursPlayerData[],
): ParcoursLobbyPayload {
  return { pin, settings: toSettings(state), players: toPlayers(players) };
}

export function buildStatePayload(
  state: ParcoursState,
  players: ParcoursPlayerData[],
  board: ParcoursCell[],
): ParcoursStatePayload {
  return {
    status: state.status,
    turnIndex: state.turnIndex,
    currentPlayerId: state.currentPlayerId,
    turnPhase: state.turnPhase,
    deadline: state.deadline,
    serverTime: Date.now(),
    players: toPlayers(players),
    board,
  };
}

export function buildStartedPayload(
  state: ParcoursState,
  players: ParcoursPlayerData[],
): ParcoursStartedPayload {
  return { order: state.order, players: toPlayers(players) };
}

export function buildTurnStartPayload(state: ParcoursState): ParcoursTurnStartPayload {
  const now = Date.now();
  return {
    turnIndex: state.turnIndex,
    currentPlayerId: state.currentPlayerId ?? '',
    phase: state.turnPhase,
    deadline: state.deadline,
    serverTime: now,
  };
}

// ========== DICE / MOVEMENT / TURN / FINISH (Phase 2) ==========

export interface ParcoursDiceResultPayload {
  playerId: string;
  value: number;
  serverTime: number;
}

export interface ParcoursPlayerMovedPayload {
  playerId: string;
  from: number;
  to: number;
}

export interface ParcoursTurnEndPayload {
  turnIndex: number;
  nextPlayerId: string | null;
  reason: 'moved' | 'timeout';
}

export interface ParcoursGameFinishedPayload {
  winnerId: string;
  players: ParcoursPublicPlayer[];
}

export function buildDiceResultPayload(playerId: string, value: number): ParcoursDiceResultPayload {
  return { playerId, value, serverTime: Date.now() };
}

export function buildPlayerMovedPayload(playerId: string, from: number, to: number): ParcoursPlayerMovedPayload {
  return { playerId, from, to };
}

export function buildTurnEndPayload(
  turnIndex: number,
  nextPlayerId: string | null,
  reason: 'moved' | 'timeout',
): ParcoursTurnEndPayload {
  return { turnIndex, nextPlayerId, reason };
}

export function buildGameFinishedPayload(
  winnerId: string,
  players: ParcoursPlayerData[],
): ParcoursGameFinishedPayload {
  return { winnerId, players: toPlayers(players) };
}