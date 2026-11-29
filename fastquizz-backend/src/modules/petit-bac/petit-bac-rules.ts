import type { AnswerMap } from '../../common/redis/petit-bac-redis.service';

/**
 * Pure Petit Bac round rules (ADR 0002 section 6). No Redis, no socket: everything here is unit-testable
 * in isolation. The orchestration (timers, Redis transitions) lives in `petit-bac.round-engine.ts`.
 */

/** `ROUND_RESULT` visible countdown before the server auto-advances (ADR 0002 section 6). */
export const ROUND_RESULT_DURATION_MS = 8_000;
/** Peer-validation timeout, consumed by T-031 (ADR 0002 section 7). */
export const VALIDATION_TIMEOUT_MS = 20_000;
/** A submitted answer is trimmed and capped at this length (ADR 0002 section 4). */
export const ANSWER_MAX_LENGTH = 40;
/** Submit-then-disconnect reconnect window (ADR 0002 section 6). */
export const REOPEN_WINDOW_MS = 60_000;
/** Size of the final podium (ADR 0002 section 5, `pb:game_finished`). */
export const PODIUM_SIZE = 3;

export interface AnswerNormalizationSuccess {
  ok: true;
  answers: AnswerMap;
}

export interface AnswerNormalizationFailure {
  ok: false;
  message: string;
}

/**
 * Validates and normalizes a `pb:submit_answers` payload (ADR 0002 section 4):
 * - the payload must be a plain object (no array, no null);
 * - every key must be one of the round categories (unknown key -> VALIDATION_ERROR);
 * - every value must be a string, trimmed, at most `ANSWER_MAX_LENGTH` chars;
 * - missing categories are accepted (they simply stay empty).
 */
export function normalizeAnswerMap(raw: unknown, categories: string[]): AnswerNormalizationSuccess | AnswerNormalizationFailure {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, message: 'answers must be an object of categoryId -> text' };
  }
  const allowed = new Set(categories);
  const answers: AnswerMap = {};
  for (const [categoryId, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!allowed.has(categoryId)) {
      return { ok: false, message: `Unknown category: ${categoryId}` };
    }
    if (typeof value !== 'string') {
      return { ok: false, message: `Answer for ${categoryId} must be a string` };
    }
    const trimmed = value.trim();
    if (trimmed.length > ANSWER_MAX_LENGTH) {
      return { ok: false, message: `Answer for ${categoryId} exceeds ${ANSWER_MAX_LENGTH} characters` };
    }
    answers[categoryId] = trimmed;
  }
  return { ok: true, answers };
}

export interface InvalidationInput {
  /** Epoch ms of the reopen deadline, 0 when no window was opened for the player. */
  reopenDeadline: number;
  now: number;
  connected: boolean;
  /** Whether the player actually submitted a copy for the round. */
  submitted: boolean;
}

/**
 * A copy is invalidated when the player submitted, the 60 s window was opened and has elapsed, and the
 * player is still disconnected (ADR 0002 section 6). The flag is derived from the `connected` hash and
 * the reopen deadline, never stored in a database column.
 */
export function isCopyInvalidated(input: InvalidationInput): boolean {
  if (!input.submitted) return false;
  if (input.connected) return false;
  if (input.reopenDeadline <= 0) return false;
  return input.now >= input.reopenDeadline;
}

/** True when the round after `roundIndex` would exceed `roundCount` (the podium is due). */
export function isFinalRound(roundIndex: number, roundCount: number): boolean {
  return roundIndex + 1 >= roundCount;
}