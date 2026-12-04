import { IsIn, IsInt, IsOptional, IsString, Length, Matches, Max, Min, Validate, ValidatorConstraint, ValidatorConstraintInterface } from 'class-validator';
import { Transform } from 'class-transformer';

/** ADR 0004: PIN `^[A-Z0-9]{6,8}$`, tokens UUID v4 (Redis-only). */
const PIN_PATTERN = /^[A-Z0-9]{6,8}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONTROL_CHARS = /[\u0000-\u001F\u007F]/;

/** Figurine/avatar ids a player can pick (mapped to an emoji on the frontend). */
export const PARCOURS_AVATARS = ['fox', 'panda', 'frog', 'lion', 'cat', 'dog', 'owl', 'penguin'] as const;
export const DEFAULT_AVATAR = 'fox';

export const NICKNAME_MAX_LENGTH = 20;
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 4;
export const MIN_TURN_DURATION_SEC = 30;
export const MAX_TURN_DURATION_SEC = 180;

@ValidatorConstraint({ name: 'isPrintableNickname', async: false })
class IsPrintableNickname implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return (
      typeof value === 'string' &&
      value.length >= 1 &&
      value.length <= NICKNAME_MAX_LENGTH &&
      !CONTROL_CHARS.test(value)
    );
  }
  defaultMessage(): string {
    return `nickname must be 1-${NICKNAME_MAX_LENGTH} characters without control characters`;
  }
}

/** `pc:create` (ADR 0004 section 3). */
export class ParcoursCreateDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, NICKNAME_MAX_LENGTH)
  @Validate(IsPrintableNickname)
  nickname: string;

  @IsInt()
  @Min(MIN_PLAYERS)
  @Max(MAX_PLAYERS)
  maxPlayers: number;

  @IsOptional()
  @IsInt()
  @Min(MIN_TURN_DURATION_SEC)
  @Max(MAX_TURN_DURATION_SEC)
  turnDurationSec?: number;

  @IsOptional()
  @IsIn(PARCOURS_AVATARS, { message: 'avatar must be a known figurine id' })
  avatar?: string;
}

/** `pc:join`. */
export class ParcoursJoinDto {
  @IsString()
  @Matches(PIN_PATTERN, { message: 'pin must be 6 to 8 uppercase letters or digits' })
  pin: string;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, NICKNAME_MAX_LENGTH)
  @Validate(IsPrintableNickname)
  nickname: string;

  @IsOptional()
  @IsIn(PARCOURS_AVATARS, { message: 'avatar must be a known figurine id' })
  avatar?: string;
}

/** `pc:reconnect`. */
export class ParcoursReconnectDto {
  @IsString()
  @Matches(UUID_PATTERN, { message: 'playerToken must be a UUID' })
  playerToken: string;
}

/** `pc:host_reconnect`. */
export class ParcoursHostReconnectDto {
  @IsString()
  @Matches(UUID_PATTERN, { message: 'hostToken must be a UUID' })
  hostToken: string;
}

/** `pc:start` — host only. */
export class ParcoursStartDto {
  @IsString()
  @Matches(PIN_PATTERN, { message: 'pin must be 6 to 8 uppercase letters or digits' })
  pin: string;

  @IsString()
  @Matches(UUID_PATTERN, { message: 'hostToken must be a UUID' })
  hostToken: string;
}

/** `pc:leave`. */
export class ParcoursLeaveDto {
  @IsString()
  @Matches(PIN_PATTERN, { message: 'pin must be 6 to 8 uppercase letters or digits' })
  pin: string;
}

/** `pc:roll_dice` — the active player only; the server rolls, the client never sends a value. */
export class ParcoursRollDiceDto {
  @IsString()
  @Matches(PIN_PATTERN, { message: 'pin must be 6 to 8 uppercase letters or digits' })
  pin: string;
}

export const PARCOURS_EVENT_NAMES = {
  create: 'pc:create',
  join: 'pc:join',
  reconnect: 'pc:reconnect',
  hostReconnect: 'pc:host_reconnect',
  start: 'pc:start',
  rollDice: 'pc:roll_dice',
  leave: 'pc:leave',
} as const;

export const PARCOURS_KNOWN_EVENTS: ReadonlySet<string> = new Set(Object.values(PARCOURS_EVENT_NAMES));