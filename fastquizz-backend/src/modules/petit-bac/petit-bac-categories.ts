/**
 * Fixed category list of the Petit Bac mode (ADR 0002 section 2). The host picks 6 or 8 of them at
 * creation; adding a category later is a code + data change, not a schema change.
 */
export const PETIT_BAC_CATEGORY_IDS = [
  'firstName',
  'country',
  'city',
  'animal',
  'dish',
  'job',
  'object',
  'brand',
] as const;

export type PetitBacCategoryId = (typeof PETIT_BAC_CATEGORY_IDS)[number];

export const PETIT_BAC_CATEGORY_ID_SET: ReadonlySet<string> = new Set(PETIT_BAC_CATEGORY_IDS);

export const MIN_CATEGORIES = 6;
export const MAX_CATEGORIES = 8;

export function isKnownCategoryId(value: unknown): value is PetitBacCategoryId {
  return typeof value === 'string' && PETIT_BAC_CATEGORY_ID_SET.has(value);
}