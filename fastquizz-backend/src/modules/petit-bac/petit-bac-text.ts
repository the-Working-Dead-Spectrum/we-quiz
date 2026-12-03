/**
 * Text normalization shared by the nickname uniqueness rule and the duplicate-answer rule
 * (ADR 0002 sections 4 and 6): NFD, diacritics stripped, lower-case, trimmed, whitespace collapsed.
 */
export function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
}

/** Key fed to `pb:{pin}:nicknames`: the case- and accent-insensitive nickname identity. */
export function nicknameKey(nickname: string): string {
  return normalizeText(nickname);
}