/**
 * Parcours des défis — board configuration and shared types (docs/parcours-defis.md sections 3 & 14,
 * ADR 0004). The 40-cell layout is static data in code: cell types are fixed (never random during a
 * game) and x/y are display-only (movement is by cell number).
 */

export type ParcoursCellType =
  | 'DEPART'
  | 'QUIZ'
  | 'BONUS'
  | 'PIEGE'
  | 'DUEL'
  | 'DEFI'
  | 'MYSTERE'
  | 'REPOS'
  | 'ARRIVEE';

export interface ParcoursCell {
  id: string;
  number: number;
  type: ParcoursCellType;
  position: { x: number; y: number };
}

export const BOARD_SIZE = 40;

/**
 * Fixed type sequence for the 40 cells (index 0 = cell 1 = DEPART, index 39 = cell 40 = ARRIVEE).
 * The 38 middle cells hold 11 QUIZ, 5 BONUS, 5 PIEGE, 4 DUEL, 6 DEFI, 4 MYSTERE, 3 REPOS, interleaved
 * deterministically (round-robin) so the board is varied but always identical for a given game.
 */
function buildMiddleSequence(): ParcoursCellType[] {
  const counts: Partial<Record<ParcoursCellType, number>> = {
    QUIZ: 11,
    BONUS: 5,
    PIEGE: 5,
    DUEL: 4,
    DEFI: 6,
    MYSTERE: 4,
    REPOS: 3,
  };
  const pools = new Map<ParcoursCellType, number>(Object.entries(counts) as Array<[ParcoursCellType, number]>);
  const order: ParcoursCellType[] = ['QUIZ', 'DEFI', 'BONUS', 'PIEGE', 'MYSTERE', 'DUEL', 'REPOS'];
  const middle: ParcoursCellType[] = [];
  let remaining = 38;
  while (remaining > 0) {
    for (const type of order) {
      const left = pools.get(type) ?? 0;
      if (left > 0) {
        middle.push(type);
        pools.set(type, left - 1);
        remaining--;
      }
    }
  }
  return middle;
}

const CELL_TYPE_SEQUENCE: ParcoursCellType[] = ['DEPART', ...buildMiddleSequence(), 'ARRIVEE'];

/** Serpentine 5x8 grid positions (display only). */
function serpentinePosition(index: number): { x: number; y: number } {
  const cols = 8;
  const row = Math.floor(index / cols);
  const colInRow = index % cols;
  const col = row % 2 === 0 ? colInRow : cols - 1 - colInRow;
  return { x: 40 + col * 100, y: 40 + row * 100 };
}

/** The static 40-cell board. */
export const PARCOURS_BOARD: ParcoursCell[] = Array.from({ length: BOARD_SIZE }, (_, index) => {
  const number = index + 1;
  let type = CELL_TYPE_SEQUENCE[index];
  if (number === 1) type = 'DEPART';
  else if (number === BOARD_SIZE) type = 'ARRIVEE';
  return {
    id: `cell_${number}`,
    number,
    type: type ?? 'REPOS',
    position: serpentinePosition(index),
  };
});

export function cellAt(number: number): ParcoursCell | null {
  if (number < 1 || number > BOARD_SIZE) return null;
  return PARCOURS_BOARD[number - 1] ?? null;
}

/** Room settings for the MVP (Phase 1). Extended by later phases. */
export interface ParcoursSettings {
  maxPlayers: number;
  turnDurationSec: number;
}