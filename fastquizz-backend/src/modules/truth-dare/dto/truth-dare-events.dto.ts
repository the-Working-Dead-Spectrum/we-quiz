import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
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
import { isKnownCategory, MAX_INTENSITY, MIN_INTENSITY } from '../truth-dare-content';

/** docs/truth-dare.md: PIN `^[A-Z0-9]{6,8}$`, tokens are UUID v4 (Redis-only). */
const PIN_PATTERN = /^[A-Z0-9]{6,8}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONTROL_CHARS = /[\u0000-\u001F\u007F]/;

export const NICKNAME_MAX_LENGTH = 20;
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 8;
export const MIN_TURNS = 1;
export const MAX_TURNS = 50;
export const MIN_TURN_DURATION_SEC = 30;
export const MAX_TURN_DURATION_SEC = 180;
export const MAX_JOKERS = 3;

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

@ValidatorConstraint({ name: 'isKnownCategoryList', async: false })
class IsKnownCategoryList implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    if (!Array.isArray(value)) return false;
    if (value.length < 1) return false;
    if (new Set(value).size !== value.length) return false;
    return value.every(isKnownCategory);
  }

  defaultMessage(): string {
    return 'categories must hold at least one known id, without duplicates';
  }
}

/** `td:create` (docs/truth-dare.md section 9). */
export class TruthDareCreateDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, NICKNAME_MAX_LENGTH)
  @Validate(IsPrintableNickname)
  nickname: string;

  @IsInt()
  @Min(MIN_PLAYERS)
  @Max(MAX_PLAYERS)
  minPlayers: number;

  @IsInt()
  @Min(MIN_PLAYERS)
  @Max(MAX_PLAYERS)
  maxPlayers: number;

  @IsInt()
  @Min(MIN_TURNS)
  @Max(MAX_TURNS)
  turnCount: number;

  @IsInt()
  @Min(MIN_TURN_DURATION_SEC)
  @Max(MAX_TURN_DURATION_SEC)
  turnDurationSec: number;

  @IsInt()
  @Min(MIN_INTENSITY)
  @Max(MAX_INTENSITY)
  maxIntensity: number;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(6)
  @Validate(IsKnownCategoryList)
  categories: string[];

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_JOKERS)
  jokersPerPlayer?: number;
}

/** `td:join` (docs/truth-dare.md section 3). */
export class TruthDareJoinDto {
  @IsString()
  @Matches(PIN_PATTERN, { message: 'pin must be 6 to 8 uppercase letters or digits' })
  pin: string;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, NICKNAME_MAX_LENGTH)
  @Validate(IsPrintableNickname)
  nickname: string;
}

/** `td:reconnect` — the player token is the only identity. */
export class TruthDareReconnectDto {
  @IsString()
  @Matches(UUID_PATTERN, { message: 'playerToken must be a UUID' })
  playerToken: string;
}

/** `td:host_reconnect`. */
export class TruthDareHostReconnectDto {
  @IsString()
  @Matches(UUID_PATTERN, { message: 'hostToken must be a UUID' })
  hostToken: string;
}

/** `td:start` / `td:stop` — host-only, PIN + host token. */
export class TruthDareHostActionDto {
  @IsString()
  @Matches(PIN_PATTERN, { message: 'pin must be 6 to 8 uppercase letters or digits' })
  pin: string;

  @IsString()
  @Matches(UUID_PATTERN, { message: 'hostToken must be a UUID' })
  hostToken: string;
}

/** `td:choose` — the active player picks a type for the current turn. */
export class TruthDareChooseDto {
  @IsString()
  @Matches(PIN_PATTERN, { message: 'pin must be 6 to 8 uppercase letters or digits' })
  pin: string;

  @IsInt()
  @Min(0)
  turnIndex: number;

  @IsIn(['ACTION', 'VERITE'], { message: 'choice must be ACTION or VERITE' })
  choice: 'ACTION' | 'VERITE';
}

/** `td:complete` / `td:pass` — the active player closes the current turn. */
export class TruthDareTurnActionDto {
  @IsString()
  @Matches(PIN_PATTERN, { message: 'pin must be 6 to 8 uppercase letters or digits' })
  pin: string;

  @IsInt()
  @Min(0)
  turnIndex: number;
}

/** `td:leave`. */
export class TruthDareLeaveDto {
  @IsString()
  @Matches(PIN_PATTERN, { message: 'pin must be 6 to 8 uppercase letters or digits' })
  pin: string;
}

export const TRUTH_DARE_EVENT_NAMES = {
  create: 'td:create',
  join: 'td:join',
  reconnect: 'td:reconnect',
  hostReconnect: 'td:host_reconnect',
  start: 'td:start',
  choose: 'td:choose',
  complete: 'td:complete',
  pass: 'td:pass',
  stop: 'td:stop',
  leave: 'td:leave',
} as const;

export const TRUTH_DARE_KNOWN_EVENTS: ReadonlySet<string> = new Set(
  Object.values(TRUTH_DARE_EVENT_NAMES),
);