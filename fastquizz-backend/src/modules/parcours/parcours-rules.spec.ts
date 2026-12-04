import { PARCOURS_BOARD, BOARD_SIZE, cellAt } from './parcours-content';
import { shuffle, shuffledOrder, rollDie, nextPosition, clampPosition, DIE_MIN, DIE_MAX } from './parcours-rules';

function seqRng(values: number[]) {
  let i = 0;
  return () => values[i++ % values.length]!;
}

describe('parcours board & rules', () => {
  it('builds exactly 40 cells with fixed depart/arrivee', () => {
    expect(PARCOURS_BOARD).toHaveLength(BOARD_SIZE);
    expect(PARCOURS_BOARD[0]!.type).toBe('DEPART');
    expect(PARCOURS_BOARD[BOARD_SIZE - 1]!.type).toBe('ARRIVEE');
    expect(cellAt(1)?.type).toBe('DEPART');
    expect(cellAt(40)?.type).toBe('ARRIVEE');
    expect(cellAt(0)).toBeNull();
    expect(cellAt(41)).toBeNull();
  });

  it('respects the cell type distribution (11 quiz, 5 bonus, 5 piege, 4 duel, 6 defi, 4 mystere, 3 repos)', () => {
    const counts: Record<string, number> = {};
    for (const cell of PARCOURS_BOARD) counts[cell.type] = (counts[cell.type] ?? 0) + 1;
    expect(counts.QUIZ).toBe(11);
    expect(counts.BONUS).toBe(5);
    expect(counts.PIEGE).toBe(5);
    expect(counts.DUEL).toBe(4);
    expect(counts.DEFI).toBe(6);
    expect(counts.MYSTERE).toBe(4);
    expect(counts.REPOS).toBe(3);
    expect(counts.DEPART).toBe(1);
    expect(counts.ARRIVEE).toBe(1);
  });

  it('shuffle is deterministic with an injected rng and never mutates the input', () => {
    const input = [1, 2, 3, 4];
    const out = shuffle(input, seqRng([0.1, 0.9, 0.5, 0.2]));
    expect(input).toEqual([1, 2, 3, 4]);
    expect([...out].sort()).toEqual([1, 2, 3, 4]);
    expect(shuffle(input, seqRng([0.1, 0.9, 0.5, 0.2]))).toEqual(out);
  });

  it('shuffledOrder keeps every player id exactly once', () => {
    const order = shuffledOrder(['a', 'b', 'c'], seqRng([0.2, 0.7, 0.4]));
    expect([...order].sort()).toEqual(['a', 'b', 'c']);
  });

  it('rollDie stays within [1,6] for any rng in [0,1)', () => {
    expect(rollDie(() => 0)).toBe(DIE_MIN);
    expect(rollDie(() => 0.999999)).toBe(DIE_MAX);
    for (let i = 0; i < 50; i++) {
      const value = rollDie();
      expect(value).toBeGreaterThanOrEqual(DIE_MIN);
      expect(value).toBeLessThanOrEqual(DIE_MAX);
    }
  });

  it('nextPosition adds the die and clamps to the board (never past cell 40, never below 1)', () => {
    expect(nextPosition(12, 4, BOARD_SIZE)).toBe(16);
    expect(nextPosition(37, 5, BOARD_SIZE)).toBe(BOARD_SIZE); // reaches arrival
    expect(nextPosition(38, 6, BOARD_SIZE)).toBe(BOARD_SIZE); // overshoots -> clamped
    expect(clampPosition(0, BOARD_SIZE)).toBe(1);
    expect(clampPosition(99, BOARD_SIZE)).toBe(BOARD_SIZE);
  });
});