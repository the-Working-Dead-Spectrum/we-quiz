import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
  Validate,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { isKnownCategoryId, MAX_CATEGORIES, MIN_CATEGORIES } from '../petit-bac-categories';

/** ADR 0002 section 1: `^[A-Z0-9]{6,8}$`. */
const PIN_PATTERN = /^[A-Z0-9]{6,8}$/;
/** ADR 0002 section 1: tokens are UUID v4, Redis-only. */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Control characters are rejected outright: they have no business in a nickname. */
const CONTROL_CHARS = /[\u0000-\u001F\u007F]/;

export const NICKNAME_MAX_LENGTH = 20;
export const MIN_ROUNDS = 1;
export const MAX_ROUNDS = 26;
export const MIN_ROUND_DURATION_SEC = 60;
export const MAX_ROUND_DURATION_SEC = 90;
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 8;

@ValidatorConstraint({ name: 'isPrintableNickname', async: false })
class IsPrintableNickname implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return typeof value === 'string' && value.length >= 1 && value.length <= NICKNAME_MAX_LENGTH && !CONTROL_CHARS.test(value);
  }

  defaultMessage(): string {
    return `nickname must be 1-${NICKNAME_MAX_LENGTH} characters without control characters`;
  }
}

@ValidatorConstraint({ name: 'isKnownCategoryList', async: false })
class IsKnownCategoryList implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    if (!Array.isArray(value)) return false;
    // ADR 0002 section 4: exactly 6 or 8 ids, not 7.
    if (value.length !== MIN_CATEGORIES && value.length !== MAX_CATEGORIES) return false;
    if (new Set(value).size !== value.length) return false;
    return value.every(isKnownCategoryId);
  }

  defaultMessage(): string {
    return `categories must hold ${MIN_CATEGORIES} or ${MAX_CATEGORIES} known ids, without duplicates`;
  }
}

/** `pb:create` (ADR 0002 section 4). `roundCount` defaults to 26 server-side when omitted. */
export class PetitBacCreateDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, NICKNAME_MAX_LENGTH)
  @Validate(IsPrintableNickname)
  nickname: string;

  @IsOptional()
  @IsInt()
  @Min(MIN_ROUNDS)
  @Max(MAX_ROUNDS)
  roundCount?: number;

  @IsInt()
  @Min(MIN_ROUND_DURATION_SEC)
  @Max(MAX_ROUND_DURATION_SEC)
  roundDurationSec: number;

  @IsInt()
  @Min(MIN_PLAYERS)
  @Max(MAX_PLAYERS)
  maxPlayers: number;

  @IsArray()
  @ArrayMinSize(MIN_CATEGORIES)
  @ArrayMaxSize(MAX_CATEGORIES)
  @Validate(IsKnownCategoryList)
  categories: string[];
}

/** `pb:join` (ADR 0002 section 4): the nickname is trimmed server-side, so `"  "` is rejected. */
export class PetitBacJoinDto {
  @IsString()
  @Matches(PIN_PATTERN, { message: 'pin must be 6 to 8 uppercase letters or digits' })
  pin: string;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, NICKNAME_MAX_LENGTH)
  @Validate(IsPrintableNickname)
  nickname: string;
}

/** `pb:reconnect` (ADR 0002 section 4): the player token is the only identity. */
export class PetitBacReconnectDto {
  @IsString()
  @Matches(UUID_PATTERN, { message: 'playerToken must be a UUID' })
  playerToken: string;
}

/** `pb:host_reconnect` (ADR 0002 section 4). */
export class PetitBacHostReconnectDto {
  @IsString()
  @Matches(UUID_PATTERN, { message: 'hostToken must be a UUID' })
  hostToken: string;
}

/** `pb:start` (ADR 0002 section 4). */
export class PetitBacStartDto {
  @IsString()
  @Matches(PIN_PATTERN, { message: 'pin must be 6 to 8 uppercase letters or digits' })
  pin: string;

  @IsString()
  @Matches(UUID_PATTERN, { message: 'hostToken must be a UUID' })
  hostToken: string;
}

/** `pb:leave` (ADR 0002 section 4). */
export class PetitBacLeaveDto {
  @IsString()
  @Matches(PIN_PATTERN, { message: 'pin must be 6 to 8 uppercase letters or digits' })
  pin: string;
}

/**
 * `pb:submit_answers` (ADR 0002 section 4). `answers` is a free-form `categoryId -> text` map; the
 * per-category validation (known id, trimmed, max length) is done by the round engine so it stays
 * unit-testable without class-validator.
 */
export class PetitBacSubmitAnswersDto {
  @IsString()
  @Matches(PIN_PATTERN, { message: 'pin must be 6 to 8 uppercase letters or digits' })
  pin: string;

  @IsInt()
  @Min(0)
  roundIndex: number;

  @IsObject()
  answers: Record<string, string>;
}

/** `pb:next_round` (ADR 0002 section 4): the host skips the auto-advance wait. */
export class PetitBacNextRoundDto {
  @IsString()
  @Matches(PIN_PATTERN, { message: 'pin must be 6 to 8 uppercase letters or digits' })
  pin: string;

  @IsString()
  @Matches(UUID_PATTERN, { message: 'hostToken must be a UUID' })
  hostToken: string;
}

/**
 * `pb:correction` (ADR 0002 section 4). `corrections` is a free-form array; the "every category of the
 * assigned copy exactly once" rule is enforced by the round engine (pure `validateCorrectionPayload`) so
 * it stays unit-testable and a violation stores nothing (`VALIDATION_ERROR`).
 */
export class PetitBacCorrectionDto {
  @IsString()
  @Matches(PIN_PATTERN, { message: 'pin must be 6 to 8 uppercase letters or digits' })
  pin: string;

  @IsInt()
  @Min(0)
  roundIndex: number;

  @IsArray()
  @ArrayMinSize(1)
  corrections: Array<{ categoryId: string; isCorrect: boolean }>;
}

/**
 * Discriminator used by the gateway to answer `VALIDATION_ERROR` on an event whose payload is not a
 * plain object (ADR 0002 section 9). Kept here so the DTO file stays the single source of the wire
 * contract.
 */
export const PETIT_BAC_EVENT_NAMES = {
  create: 'pb:create',
  join: 'pb:join',
  reconnect: 'pb:reconnect',
  hostReconnect: 'pb:host_reconnect',
  start: 'pb:start',
  leave: 'pb:leave',
  submitAnswers: 'pb:submit_answers',
  correction: 'pb:correction',
  nextRound: 'pb:next_round',
} as const;

export const PETIT_BAC_KNOWN_EVENTS: ReadonlySet<string> = new Set(Object.values(PETIT_BAC_EVENT_NAMES));