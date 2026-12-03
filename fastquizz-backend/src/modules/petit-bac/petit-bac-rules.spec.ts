import {
  ANSWER_MAX_LENGTH,
  isCopyInvalidated,
  isFinalRound,
  normalizeAnswerMap,
} from './petit-bac-rules';

describe('petit bac round rules (ADR 0002 section 6)', () => {
  const categories = ['firstName', 'country', 'city'];

  describe('normalizeAnswerMap', () => {
    it('trims values and keeps only known categories', () => {
      const result = normalizeAnswerMap({ firstName: '  Alice ', country: 'France' }, categories);
      expect(result).toEqual({ ok: true, answers: { firstName: 'Alice', country: 'France' } });
    });

    it('accepts missing categories (empty copy)', () => {
      expect(normalizeAnswerMap({}, categories)).toEqual({ ok: true, answers: {} });
    });

    it.each([
      ['a non-object payload', ['firstName', 'Alice']],
      ['null', null],
      ['an unknown category', { nickname: 'Alice' }],
      ['a non-string value', { firstName: 42 }],
    ])('rejects %s', (_label, payload) => {
      expect(normalizeAnswerMap(payload, categories).ok).toBe(false);
    });

    it('rejects a value longer than ANSWER_MAX_LENGTH once trimmed', () => {
      const tooLong = 'a'.repeat(ANSWER_MAX_LENGTH + 1);
      expect(normalizeAnswerMap({ firstName: tooLong }, categories).ok).toBe(false);
      // Exactly the limit, with surrounding spaces, is accepted after trimming.
      const atLimit = `  ${'a'.repeat(ANSWER_MAX_LENGTH)}  `;
      expect(normalizeAnswerMap({ firstName: atLimit }, categories)).toEqual({
        ok: true,
        answers: { firstName: 'a'.repeat(ANSWER_MAX_LENGTH) },
      });
    });
  });

  describe('isCopyInvalidated', () => {
    const base = { reopenDeadline: 1_000, now: 2_000, connected: false, submitted: true };

    it('invalidates a submitted copy whose window elapsed while disconnected', () => {
      expect(isCopyInvalidated(base)).toBe(true);
    });

    it.each([
      ['the player reconnected', { connected: true }],
      ['the window is still open', { now: 500 }],
      ['no window was opened', { reopenDeadline: 0 }],
      ['the player never submitted', { submitted: false }],
    ])('does not invalidate when %s', (_label, override) => {
      expect(isCopyInvalidated({ ...base, ...override })).toBe(false);
    });
  });

  describe('isFinalRound', () => {
    it('is true only on the last round', () => {
      expect(isFinalRound(24, 26)).toBe(false);
      expect(isFinalRound(25, 26)).toBe(true);
    });
  });
});