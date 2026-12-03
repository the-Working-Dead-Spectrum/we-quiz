import {
  assignCopies,
  computePoints,
  normalizeAnswer,
  validateCorrectionPayload,
  OrderedPlayerRef,
  ValidationCopy,
} from './petit-bac.validation';

/**
 * Pure peer-validation and scoring tests (T-031, ADR 0002 sections 6 and 7). No Redis, no socket: the
 * normalization, the barème, the duplicate filter and the cyclic assignment are exercised in isolation.
 */
describe('petit bac validation & scoring (ADR 0002 sections 6-7)', () => {
  const categories = ['firstName', 'city'];

  const players = (...refs: Array<[string, number]>): OrderedPlayerRef[] =>
    refs.map(([id, joinedAt]) => ({ id, joinedAt }));

  describe('normalizeAnswer', () => {
    it('strips diacritics, lower-cases, trims and collapses inner whitespace (NFD)', () => {
      expect(normalizeAnswer('  Abidjan ')).toBe('abidjan');
      expect(normalizeAnswer('ABIDJAN')).toBe('abidjan');
      expect(normalizeAnswer('Aïcha   Kéita')).toBe('aicha keita');
    });
  });

  describe('assignCopies (cyclic, ADR 0002 section 7)', () => {
    it('is a derangement for N = 2 (each corrects the other, never itself)', () => {
      const result = assignCopies(players(['p1', 0], ['p2', 1]), new Set<string>());
      expect(result).toEqual([
        { correctorId: 'p1', targetId: 'p2' },
        { correctorId: 'p2', targetId: 'p1' },
      ]);
    });

    it('assigns each player to the next one for N = 8 (last wraps to first)', () => {
      const refs = players(
        ['p1', 0], ['p2', 1], ['p3', 2], ['p4', 3],
        ['p5', 4], ['p6', 5], ['p7', 6], ['p8', 7],
      );
      const result = assignCopies(refs, new Set<string>());
      expect(result).toHaveLength(8);
      expect(result[0]).toEqual({ correctorId: 'p1', targetId: 'p2' });
      expect(result[7]).toEqual({ correctorId: 'p8', targetId: 'p1' });
      // Nobody corrects their own copy.
      expect(result.every((a) => a.correctorId !== a.targetId)).toBe(true);
    });

    it('orders by joinedAt then id, not by array position', () => {
      const result = assignCopies(players(['p2', 1], ['p1', 0]), new Set<string>());
      expect(result).toEqual([
        { correctorId: 'p1', targetId: 'p2' },
        { correctorId: 'p2', targetId: 'p1' },
      ]);
    });

    it('computes the cycle over the reduced eligible set (invalidated players neither correct nor are corrected)', () => {
      // Order p1, p2, p3, p4 with p1 and p3 invalidated: eligible set is {p2, p4} in joinedAt order,
      // so p2 corrects p4 and p4 corrects p2. p4's copy is reviewed: no more free "deemed valid" gift.
      const result = assignCopies(
        players(['p1', 0], ['p2', 1], ['p3', 2], ['p4', 3]),
        new Set<string>(['p1', 'p3']),
      );
      expect(result).toEqual([
        { correctorId: 'p2', targetId: 'p4' },
        { correctorId: 'p4', targetId: 'p2' },
      ]);
      expect(result.every((a) => a.correctorId !== a.targetId)).toBe(true);
    });

    it('completes the cycle over the eligible subset when invalidations alternate (N = 6)', () => {
      // p1, p3, p5 invalidated -> eligible {p2, p4, p6}: p2 -> p4 -> p6 -> p2, no empty assignment.
      const result = assignCopies(
        players(['p1', 0], ['p2', 1], ['p3', 2], ['p4', 3], ['p5', 4], ['p6', 5]),
        new Set<string>(['p1', 'p3', 'p5']),
      );
      expect(result).toEqual([
        { correctorId: 'p2', targetId: 'p4' },
        { correctorId: 'p4', targetId: 'p6' },
        { correctorId: 'p6', targetId: 'p2' },
      ]);
      expect(result.every((a) => a.correctorId !== a.targetId)).toBe(true);
    });

    it('returns an empty assignment when fewer than 2 players are eligible (void round, D2)', () => {
      expect(assignCopies(players(['p1', 0], ['p2', 1]), new Set<string>(['p2']))).toEqual([]); // 1 eligible
      expect(assignCopies(players(['p1', 0]), new Set<string>())).toEqual([]); // 1 eligible
      expect(assignCopies(players(['p1', 0], ['p2', 1]), new Set<string>(['p1', 'p2']))).toEqual([]); // 0 eligible
    });
  });

  describe('validateCorrectionPayload (ADR 0002 section 4)', () => {
    it('accepts exactly one verdict per category', () => {
      expect(
        validateCorrectionPayload(
          [{ categoryId: 'firstName', isCorrect: true }, { categoryId: 'city', isCorrect: false }],
          categories,
        ),
      ).toEqual({ ok: true, corrections: { firstName: true, city: false } });
    });

    it.each([
      ['a missing category', [{ categoryId: 'firstName', isCorrect: true }]],
      ['a duplicate category', [
        { categoryId: 'firstName', isCorrect: true },
        { categoryId: 'firstName', isCorrect: false },
        { categoryId: 'city', isCorrect: true },
      ]],
      ['an unknown category', [
        { categoryId: 'firstName', isCorrect: true },
        { categoryId: 'nickname', isCorrect: true },
      ]],
      ['a non-boolean verdict', [
        { categoryId: 'firstName', isCorrect: 'yes' },
        { categoryId: 'city', isCorrect: true },
      ]],
      ['a non-array payload', { firstName: true }],
    ])('rejects %s', (_label, payload) => {
      expect(validateCorrectionPayload(payload, categories).ok).toBe(false);
    });
  });

  describe('computePoints (barème, play-context.md §4.7)', () => {
    const copy = (playerId: string, answers: Record<string, string>, invalidated = false): ValidationCopy => ({
      playerId,
      answers,
      invalidated,
    });

    it('gives 10 to a correct and unique answer, 0 to an incorrect one and 0 to an empty one', () => {
      const scored = computePoints(
        ['city'],
        [copy('p1', { city: 'Abidjan' }), copy('p2', { city: 'Paris' }), copy('p3', { city: '' })],
        { p1: { city: true }, p2: { city: false } }, // p3: no correction -> empty anyway
      );
      expect(pointsOf(scored, 'p1', 'city')).toBe(10);
      expect(pointsOf(scored, 'p2', 'city')).toBe(0);
      expect(pointsOf(scored, 'p3', 'city')).toBe(0);
    });

    it('gives 5 to identical correct answers, normalized (Abidjan / abidjan / ABIDJAN)', () => {
      const scored = computePoints(
        ['city'],
        [copy('p1', { city: 'Abidjan' }), copy('p2', { city: 'abidjan ' }), copy('p3', { city: 'ABIDJAN' })],
        { p1: { city: true }, p2: { city: true }, p3: { city: true } },
      );
      for (const id of ['p1', 'p2', 'p3']) {
        expect(pointsOf(scored, id, 'city')).toBe(5);
        expect(answerOf(scored, id, 'city')?.isDuplicate).toBe(true);
      }
    });

    it('does not flag identical but incorrect answers as duplicates (0 point each)', () => {
      const scored = computePoints(
        ['city'],
        [copy('p1', { city: 'Paris' }), copy('p2', { city: 'Paris' })],
        { p1: { city: false }, p2: { city: false } },
      );
      for (const id of ['p1', 'p2']) {
        expect(pointsOf(scored, id, 'city')).toBe(0);
        expect(answerOf(scored, id, 'city')?.isDuplicate).toBe(false);
      }
    });

    it('treats an unreviewed answer (null) as correct (10) and distinct from an invalidated one (false, 0)', () => {
      const scored = computePoints(
        ['city'],
        [copy('p1', { city: 'Abidjan' }), copy('p2', { city: 'Abidjan' }, true)],
        {}, // no correction stored for p1 -> deemed valid; p2 invalidated
      );
      const p1 = answerOf(scored, 'p1', 'city');
      const p2 = answerOf(scored, 'p2', 'city');
      expect(p1?.isCorrect).toBeNull();
      expect(pointsOf(scored, 'p1', 'city')).toBe(10);
      expect(p2?.isCorrect).toBe(false);
      expect(pointsOf(scored, 'p2', 'city')).toBe(0);
      expect(p2?.isDuplicate).toBe(false);
      expect(scored.find((s) => s.playerId === 'p2')?.invalidated).toBe(true);
    });
  });
});

function answerOf(scored: ReturnType<typeof computePoints>, playerId: string, categoryId: string) {
  return scored.find((s) => s.playerId === playerId)?.answers.find((a) => a.categoryId === categoryId);
}

function pointsOf(scored: ReturnType<typeof computePoints>, playerId: string, categoryId: string): number {
  return answerOf(scored, playerId, categoryId)?.points ?? -1;
}