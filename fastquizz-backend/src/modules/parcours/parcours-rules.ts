/**
 * Pure Parcours des défis rules (ADR 0004). No Redis, no socket: unit-testable in isolation.
 * Phase 1 only needs a deterministic shuffle for the player order; later phases add dice/moves.
 */

export type Rng = () => number;

/** Fisher-Yates shuffle (pure: never mutates the input). `rng` is injectable for deterministic tests. */
export function shuffle<T>(items: readonly T[], rng: Rng = Math.random): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j] as T, copy[i] as T];
  }
  return copy;
}

/** The player order for a new game: the arrival order, shuffled once (ADR 0004 section 5). */
export function shuffledOrder(playerIds: readonly string[], rng: Rng = Math.random): string[] {
  return shuffle(playerIds, rng);
}

// ========== DICE & MOVEMENT (ADR 0004 sections 5 & 16) ==========

export const DIE_MIN = 1;
export const DIE_MAX = 6;

/** A single six-faced die roll. `rng` is injectable for deterministic tests; the server uses a secure RNG. */
export function rollDie(rng: Rng = Math.random): number {
  return Math.floor(rng() * (DIE_MAX - DIE_MIN + 1)) + DIE_MIN;
}

/** Keeps a position inside the board: never below cell 1, never past the last cell. */
export function clampPosition(position: number, boardSize: number): number {
  if (position < 1) return 1;
  if (position > boardSize) return boardSize;
  return position;
}

/** New position after a roll: `position + die`, clamped to the board (reaching the last cell wins). */
export function nextPosition(position: number, die: number, boardSize: number): number {
  return clampPosition(position + die, boardSize);
}