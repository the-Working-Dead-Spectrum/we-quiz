// Mode Survie (T-027) — pure, framework-free helpers shared by the host and player stores
// and the Svelte components. Keeping them here makes the elimination / podium rules unit-testable
// without a WebSocket or a DOM.

import type { LeaderboardEntry, MancheTermineeEvent, PlayerPublic } from '$lib/types';

/** A player is eliminated in survival mode when they have no lives left. */
export function isEliminated(player: Pick<PlayerPublic, 'lives'>): boolean {
  return player.lives <= 0;
}

/** Survivors of a manche (players still holding at least one life), in input order. */
export function survivalSurvivors(players: PlayerPublic[]): PlayerPublic[] {
  return players.filter((player) => !isEliminated(player));
}

/** Players eliminated at the end of a manche (0 lives), in input order. */
export function survivalEliminated(players: PlayerPublic[]): PlayerPublic[] {
  return players.filter(isEliminated);
}

/** Survival: the game ends (podium) when at most this many players are still alive. */
export const SURVIVAL_PODIUM_THRESHOLD = 3;

/** Survival: true when the round must jump straight to the podium (<= threshold survivors). */
export function isSurvivalPodiumReached(survivorCount: number): boolean {
  return survivorCount <= SURVIVAL_PODIUM_THRESHOLD;
}

/**
 * Survival: true when the local player is still alive. Undefined lives (classic mode) counts as
 * alive so the flag never hides a classic player.
 */
export function isPlayerAlive(player: Pick<PlayerPublic, 'lives'> | undefined | null): boolean {
  if (!player) return false;
  return player.lives === undefined || player.lives > 0;
}

/** Renders a lives count as a compact, screen-reader friendly label (e.g. "3 vies", "1 vie"). */
export function livesLabel(lives: number): string {
  return `${lives} vie${lives > 1 ? 's' : ''}`;
}

/** Index (0-based) of `playerId` in a manche survivors list, or -1. */
export function mancheSurvivorIndex(manche: MancheTermineeEvent | null, playerId: string | null): number {
  if (!manche || !playerId) return -1;
  return manche.survivors.findIndex((entry) => entry.playerId === playerId);
}

/** Leaderboard entry of `playerId` in a manche (survivor or eliminated), or null. */
export function mancheEntryFor(
  manche: MancheTermineeEvent | null,
  playerId: string | null,
): LeaderboardEntry | null {
  if (!manche || !playerId) return null;
  return (
    manche.survivors.find((entry) => entry.playerId === playerId) ??
    manche.eliminated.find((entry) => entry.playerId === playerId) ??
    null
  );
}