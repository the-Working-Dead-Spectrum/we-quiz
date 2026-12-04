import { WsException } from '@nestjs/websockets';

/** Error codes sent by the server in the `error` event (ADR 0004 section 8). */
export const PARCOURS_ERROR_CODES = [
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
  'NO_POWER',
  'INVALID_COMMAND',
  'INTERNAL_ERROR',
] as const;

export type ParcoursErrorCode = (typeof PARCOURS_ERROR_CODES)[number];

export interface ParcoursErrorPayload {
  code: ParcoursErrorCode;
  message: string;
}

export function isParcoursErrorPayload(value: unknown): value is ParcoursErrorPayload {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as { code?: unknown; message?: unknown };
  return (
    typeof candidate.code === 'string' &&
    (PARCOURS_ERROR_CODES as readonly string[]).includes(candidate.code) &&
    typeof candidate.message === 'string'
  );
}

export class ParcoursError extends WsException {
  constructor(
    public readonly code: ParcoursErrorCode,
    message: string,
  ) {
    super({ code, message });
  }
}