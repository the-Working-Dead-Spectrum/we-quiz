import { WsException } from '@nestjs/websockets';

/**
 * Error codes sent by the server in the `error` event (docs/truth-dare.md sections 7 & 10).
 */
export const TRUTH_DARE_ERROR_CODES = [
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
  'NOT_YOUR_TURN',
  'ALREADY_ACTED',
  'NO_JOKER_LEFT',
  'INTERNAL_ERROR',
] as const;

export type TruthDareErrorCode = (typeof TRUTH_DARE_ERROR_CODES)[number];

export interface TruthDareErrorPayload {
  code: TruthDareErrorCode;
  message: string;
}

export function isTruthDareErrorPayload(value: unknown): value is TruthDareErrorPayload {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as { code?: unknown; message?: unknown };
  return (
    typeof candidate.code === 'string' &&
    (TRUTH_DARE_ERROR_CODES as readonly string[]).includes(candidate.code) &&
    typeof candidate.message === 'string'
  );
}

/**
 * Domain error carrying a Truth or Dare error code. Extends WsException so the gateway exception filter
 * forwards `{ code, message }` as is.
 */
export class TruthDareError extends WsException {
  constructor(
    public readonly code: TruthDareErrorCode,
    message: string,
  ) {
    super({ code, message });
  }
}