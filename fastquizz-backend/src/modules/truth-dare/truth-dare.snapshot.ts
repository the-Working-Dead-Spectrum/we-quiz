import { TruthDareSettings } from './truth-dare-content';
import { TruthDarePlayerData, TruthDareState, TruthDareTurnPhase } from '../../common/redis/truth-dare-redis.service';

/**
 * Public wire payloads of the Truth or Dare mode (docs/truth-dare.md section 10).
 *
 * Rule enforced here, once: no snapshot ever carries `hostToken` (only `td:created`) or a player token
 * (only `td:joined`), and the deck / upcoming challenges never leave the server.
 */

export interface TruthDarePublicPlayer {
  id: string;
  nickname: string;
  connected: boolean;
  jokers: number;
}

export interface TruthDareCreatedPayload {
  pin: string;
  hostToken: string;
  status: string;
  settings: TruthDareSettings;
}

export interface TruthDareJoinedPayload {
  playerId: string;
  playerToken: string;
  pin: string;
  nickname: string;
  players: TruthDarePublicPlayer[];
}

export interface TruthDareStatePayload {
  status: string;
  turnIndex: number;
  turnCount: number;
  activePlayerId: string | null;
  turnPhase: TruthDareTurnPhase;
  deadline: number;
  serverTime: number;
  players: TruthDarePublicPlayer[];
}

export interface TruthDareLobbyPayload {
  pin: string;
  settings: TruthDareSettings;
  players: TruthDarePublicPlayer[];
}

export interface TruthDareTurnStartedPayload {
  turnIndex: number;
  turnCount: number;
  activePlayerId: string;
  phase: TruthDareTurnPhase;
  durationSec: number;
  turnStartTime: number;
  serverTime: number;
}

export interface TruthDareChallengePayload {
  turnIndex: number;
  playerId: string;
  type: 'ACTION' | 'VERITE';
  content: string;
  category: string;
  intensity: number;
}

export interface TruthDareTurnCompletedPayload {
  turnIndex: number;
  playerId: string;
  outcome: 'COMPLETED' | 'PASSED';
}

export interface TruthDareGameFinishedPayload {
  turnCount: number;
  players: TruthDarePublicPlayer[];
}

function toPublicPlayer(player: TruthDarePlayerData): TruthDarePublicPlayer {
  return {
    id: player.id,
    nickname: player.nickname,
    connected: player.connected,
    jokers: player.jokers,
  };
}

function toSettings(state: TruthDareState): TruthDareSettings {
  return {
    minPlayers: state.minPlayers,
    maxPlayers: state.maxPlayers,
    turnCount: state.turnCount,
    turnDurationSec: state.turnDurationSec,
    maxIntensity: state.maxIntensity,
    categories: state.categories,
    jokersPerPlayer: state.jokersPerPlayer,
  };
}

function toPlayers(players: TruthDarePlayerData[]): TruthDarePublicPlayer[] {
  return players.map(toPublicPlayer);
}

export function buildCreatedPayload(
  pin: string,
  hostToken: string,
  state: TruthDareState,
): TruthDareCreatedPayload {
  return { pin, hostToken, status: state.status, settings: toSettings(state) };
}

export function buildJoinedPayload(
  pin: string,
  playerId: string,
  playerToken: string,
  nickname: string,
  players: TruthDarePlayerData[],
): TruthDareJoinedPayload {
  return { playerId, playerToken, pin, nickname, players: toPlayers(players) };
}

export function buildLobbyPayload(
  pin: string,
  state: TruthDareState,
  players: TruthDarePlayerData[],
): TruthDareLobbyPayload {
  return { pin, settings: toSettings(state), players: toPlayers(players) };
}

export function buildStatePayload(
  state: TruthDareState,
  players: TruthDarePlayerData[],
): TruthDareStatePayload {
  return {
    status: state.status,
    turnIndex: state.turnIndex,
    turnCount: state.turnCount,
    activePlayerId: state.activePlayerId,
    turnPhase: state.turnPhase,
    deadline: state.deadline,
    serverTime: Date.now(),
    players: toPlayers(players),
  };
}

export function buildTurnStartedPayload(state: TruthDareState): TruthDareTurnStartedPayload {
  const turnStartTime = Date.now();
  return {
    turnIndex: state.turnIndex,
    turnCount: state.turnCount,
    activePlayerId: state.activePlayerId ?? '',
    phase: state.turnPhase,
    durationSec: state.turnDurationSec,
    turnStartTime,
    serverTime: turnStartTime,
  };
}

export function buildGameFinishedPayload(
  state: TruthDareState,
  players: TruthDarePlayerData[],
): TruthDareGameFinishedPayload {
  return { turnCount: state.turnCount, players: toPlayers(players) };
}