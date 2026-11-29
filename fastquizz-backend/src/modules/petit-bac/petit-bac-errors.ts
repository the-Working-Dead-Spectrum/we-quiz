import { WsException } from '@nestjs/websockets';

/**
 * Error codes sent by the server in the `error` event (ADR 0002 section 9).
 */
export const PETIT_BAC_ERROR_CODES = [
  'VALIDATION_ERROR',
  'GAME_NOT_FOUND',
  'HOST_UNAUTHORIZED',
  'INVALID_STATE',
  'NOT_ENOUGH_PLAYERS',
  'ROOM_FULL',
  'NICKNAME_TAKEN',
  'GAME_ALREADY_STARTED',
  'INVALID_TOKEN',
  'PLAYER_NOT_FOUND',
  'ALREADY_SUBMITTED',
  'INVALID_ROUND',
  'LETTERS_EXHAUSTED',
  'INTERNAL_ERROR',
] as const;

export type PetitBacErrorCode = (typeof PETIT_BAC_ERROR_CODES)[number];

export interface PetitBacErrorPayload {
  code: PetitBacErrorCode;
  message: string;
}

export function isPetitBacErrorPayload(value: unknown): value is PetitBacErrorPayload {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as { code?: unknown; message?: unknown };
  return (
    typeof candidate.code === 'string' &&
    (PETIT_BAC_ERROR_CODES as readonly string[]).includes(candidate.code) &&
    typeof candidate.message === 'string'
  );
}

/**
 * Domain error carrying an ADR 0002 error code.
 * Extends WsException so the gateway exception filter forwards `{ code, message }` as is.
 */
export class PetitBacError extends WsException {
  constructor(
    public readonly code: PetitBacErrorCode,
    message: string,
  ) {
    super({ code, message });
  }
}