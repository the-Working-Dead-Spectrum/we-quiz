import {
  buildDeck,
  drawChallenge,
  isValidChoice,
  nextActivePlayerId,
  shuffle,
} from './truth-dare-rules';
import { TruthDareChallenge, TruthDareSettings } from './truth-dare-content';

/** Deterministic RNG cycling through a fixed sequence. */
function seqRng(values: number[]) {
  let i = 0;
  return () => values[i++ % values.length]!;
}

const settings: TruthDareSettings = {
  minPlayers: 2,
  maxPlayers: 8,
  turnCount: 10,
  turnDurationSec: 60,
  maxIntensity: 3,
  categories: ['HUMOUR', 'AMITIE', 'COUPLE', 'CREATIVITE', 'CONNAISSANCE', 'GROUPE'],
  jokersPerPlayer: 1,
};

const challenge = (id: string, category: string, type: 'ACTION' | 'VERITE' = 'ACTION'): TruthDareChallenge => ({
  id,
  type,
  category: category as TruthDareChallenge['category'],
  intensity: 1,
  content: id,
});

describe('truth-dare rules', () => {
  it('shuffle is deterministic with an injected rng and never mutates the input', () => {
    const input = [1, 2, 3, 4];
    const out = shuffle(input, seqRng([0.1, 0.9, 0.5, 0.2]));
    expect(input).toEqual([1, 2, 3, 4]);
    expect(out).toHaveLength(4);
    expect([...out].sort()).toEqual([1, 2, 3, 4]);
    // Same seed -> same output.
    expect(shuffle(input, seqRng([0.1, 0.9, 0.5, 0.2]))).toEqual(out);
  });

  it('buildDeck keeps only challenges allowed by intensity and categories', () => {
    const deck = buildDeck('ACTION', { ...settings, maxIntensity: 1, categories: ['HUMOUR'] });
    expect(deck.length).toBeGreaterThan(0);
    expect(deck.every((c) => c.type === 'ACTION' && c.intensity <= 1 && c.category === 'HUMOUR')).toBe(true);
  });

  it('drawChallenge pops the first item and avoids the previous category when possible', () => {
    const deck = [challenge('a', 'HUMOUR'), challenge('b', 'AMITIE'), challenge('c', 'HUMOUR')];
    const first = drawChallenge(deck, null);
    expect(first.picked?.id).toBe('a');
    // last category = HUMOUR: the next HUMOUR (c) is skipped in favour of AMITIE (b).
    const second = drawChallenge(first.remaining, 'HUMOUR');
    expect(second.picked?.id).toBe('b');
  });

  it('drawChallenge returns null on an empty deck', () => {
    expect(drawChallenge([], null)).toEqual({ picked: null, remaining: [] });
  });

  it('isValidChoice only accepts ACTION / VERITE', () => {
    expect(isValidChoice('ACTION')).toBe(true);
    expect(isValidChoice('VERITE')).toBe(true);
    expect(isValidChoice('MAYBE')).toBe(false);
  });

  it('nextActivePlayerId is cyclic and skips disconnected players', () => {
    const order = ['p1', 'p2', 'p3'];
    expect(nextActivePlayerId(order, 'p1', new Set(['p1', 'p2', 'p3']))).toBe('p2');
    expect(nextActivePlayerId(order, 'p3', new Set(['p1', 'p2', 'p3']))).toBe('p1');
    // p2 disconnected: p1 -> p3.
    expect(nextActivePlayerId(order, 'p1', new Set(['p1', 'p3']))).toBe('p3');
    // Nobody else connected.
    expect(nextActivePlayerId(order, 'p1', new Set(['p1']))).toBeNull();
  });
});