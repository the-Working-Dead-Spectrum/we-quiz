import {
  challengesOfType,
  TruthDareChallenge,
  TruthDareChallengeType,
  TruthDareSettings,
} from './truth-dare-content';

/**
 * Pure Truth or Dare rules (docs/truth-dare.md sections 5-8). No Redis, no socket: everything here is
 * unit-testable in isolation. The orchestration (timers, Redis transitions) lives in the engine.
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

/**
 * Builds the shuffled draw deck of one type for a game, keeping only the challenges the room allows
 * (intensity <= maxIntensity and category in the selected categories — docs/truth-dare.md section 6).
 */
export function buildDeck(
  type: TruthDareChallengeType,
  settings: TruthDareSettings,
  rng: Rng = Math.random,
): TruthDareChallenge[] {
  const allowed = new Set(settings.categories);
  return shuffle(
    challengesOfType(type).filter(
      (challenge) => challenge.intensity <= settings.maxIntensity && allowed.has(challenge.category),
    ),
    rng,
  );
}

export interface DrawResult {
  picked: TruthDareChallenge | null;
  remaining: TruthDareChallenge[];
}

/**
 * Pops the next challenge of the deck, avoiding (when possible) the same category as the previous one
 * (docs/truth-dare.md section 5: "éviter autant que possible les défis similaires consécutifs"). When the
 * deck is empty the caller rebuilds it (reuse allowed once the bank is exhausted).
 */
export function drawChallenge(
  deck: readonly TruthDareChallenge[],
  lastCategory: string | null,
): DrawResult {
  if (deck.length === 0) return { picked: null, remaining: [] };
  const remaining = [...deck];
  let index = 0;
  if (lastCategory && remaining[0]!.category === lastCategory) {
    const alt = remaining.findIndex((challenge) => challenge.category !== lastCategory);
    if (alt > 0) index = alt;
  }
  const [picked] = remaining.splice(index, 1);
  return { picked: picked ?? null, remaining };
}

export function isValidChoice(value: unknown): value is TruthDareChallengeType {
  return value === 'ACTION' || value === 'VERITE';
}

/**
 * The next active player in cyclic join order after `currentId`, skipping disconnected players. Returns
 * null when nobody else is connected (the game then waits for a reconnect rather than blocking).
 */
export function nextActivePlayerId(
  order: readonly string[],
  currentId: string | null,
  connected: ReadonlySet<string>,
): string | null {
  if (order.length === 0) return null;
  const start = currentId ? order.indexOf(currentId) : -1;
  for (let step = 1; step <= order.length; step++) {
    const candidate = order[(start + step + order.length) % order.length]!;
    if (candidate === currentId) continue;
    if (connected.has(candidate)) return candidate;
  }
  return null;
}