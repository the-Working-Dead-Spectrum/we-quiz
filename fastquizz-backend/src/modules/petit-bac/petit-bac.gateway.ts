import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Injectable, Logger, OnModuleDestroy, UseFilters, UseGuards, UsePipes, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SkipThrottle } from '@nestjs/throttler';
import { randomUUID } from 'crypto';
import { IncomingMessage } from 'http';
import { Server, WebSocket } from 'ws';
import { AddPlayerResult, PetitBacRedisService, PetitBacState } from '../../common/redis/petit-bac-redis.service';
import { safeEqual } from '../../common/security/safe-equal';
import { PrismaService } from '../../prisma/prisma.service';
import { GameIdentifierService } from '../game/game-identifier.service';
import { OpenSocketGuard } from '../game/open-socket.guard';
import { PetitBacError } from './petit-bac-errors';
import { PetitBacResultService } from './petit-bac-result.service';
import { PetitBacWsExceptionFilter } from './petit-bac-ws-exception.filter';
import {
  PetitBacCorrectionDto,
  PetitBacCreateDto,
  PetitBacHostReconnectDto,
  PetitBacJoinDto,
  PetitBacLeaveDto,
  PetitBacNextRoundDto,
  PetitBacReconnectDto,
  PetitBacStartDto,
  PetitBacSubmitAnswersDto,
  PETIT_BAC_KNOWN_EVENTS,
} from './dto/petit-bac-events.dto';
import {
  buildCreatedPayload,
  buildJoinedPayload,
  buildLobbyPayload,
  buildRoundStartedPayload,
  buildStatePayload,
} from './petit-bac.snapshot';
import { nicknameKey } from './petit-bac-text';
import { PetitBacRoundEngine } from './petit-bac.round-engine';

/** Socket enriched with the Petit Bac binding (set by create / join / reconnect). */
export interface PetitBacSocket extends WebSocket {
  pin?: string;
  isHost?: boolean;
  playerId?: string;
}

const WS_MAX_PAYLOAD_BYTES = 16 * 1024;
const POLICY_VIOLATION_CLOSE_CODE = 1008;
const DEFAULT_FRONTEND_URL = 'http://localhost:5173';
const DEFAULT_ROUND_COUNT = 26;
const MIN_PLAYERS_TO_START = 2;
const PIN_ALLOCATION_ATTEMPTS = 10;

const JOIN_ERROR_MESSAGES: Record<Exclude<AddPlayerResult, 'OK'>, string> = {
  GAME_NOT_FOUND: 'Game not found',
  GAME_ALREADY_STARTED: 'This game has already started',
  ROOM_FULL: 'This game is full',
  NICKNAME_TAKEN: 'This nickname is already taken in this game',
};

/**
 * Live Petit Bac gateway - WebSocket protocol, normative contract: docs/adr/0002-petit-bac-integration.md.
 *
 * Scope at T-029: transport, identity tokens, the whole LOBBY phase and the round-0 start. The round
 * engine (T-030) and peer validation (T-031) add their own handlers on this same path.
 *
 * - Transport: `ws` through WsAdapter (main.ts), path `/petit-bac` (WsAdapter has no namespaces).
 * - Every handler error becomes the ADR `error` event through PetitBacWsExceptionFilter.
 * - The global HTTP throttler is skipped: it keys by `req.ip`, absent on a WS message, so every socket
 *   would share one bucket (same rationale as GameGateway).
 */
@WebSocketGateway({ path: '/petit-bac', maxPayload: WS_MAX_PAYLOAD_BYTES })
@SkipThrottle()
@UseFilters(new PetitBacWsExceptionFilter())
@UseGuards(new OpenSocketGuard())
@UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
@Injectable()
export class PetitBacGateway implements OnGatewayConnection, OnGatewayDisconnect, OnModuleDestroy {
  @WebSocketServer()
  server: Server;

  private readonly logger = new Logger(PetitBacGateway.name);
  private readonly allowedOrigin: string;

  constructor(
    private readonly redis: PetitBacRedisService,
    private readonly identifiers: GameIdentifierService,
    private readonly prisma: PrismaService,
    private readonly rounds: PetitBacRoundEngine,
    private readonly results: PetitBacResultService,
    configService: ConfigService,
  ) {
    this.allowedOrigin = normalizeOrigin(configService.get<string>('app.frontendUrl') || DEFAULT_FRONTEND_URL);
    // The engine owns the server-side timers and sends through the gateway (no circular DI).
    this.rounds.setBroadcaster((pin, event, data) => {
      this.broadcast(pin, event, data);
      if (event === 'pb:round_result') {
        void this.redis.setLastRoundResult(pin, data);
      }
    });
    this.rounds.setPlayerSender((pin, playerId, event, data) => this.sendToPlayer(pin, playerId, event, data));
    // T-032: the engine hands the finished-game snapshot to the result service for the durable write.
    this.rounds.setFinishedHandler((pin, snapshot) => this.results.persistFinishedGame(pin, snapshot));
  }

  onModuleDestroy(): void {
    this.rounds.dispose();
    this.logger.debug('Petit Bac gateway destroyed');
  }

  // ========== CONNECTION HANDLING ==========

  /** ADR 0002 section 1: an `Origin` different from app.frontendUrl is closed with 1008; no Origin is accepted. */
  handleConnection(client: PetitBacSocket, request?: IncomingMessage): void {
    const origin = request?.headers?.origin;
    if (origin !== undefined && normalizeOrigin(origin) !== this.allowedOrigin) {
      this.logger.warn(`Petit Bac connection refused: origin "${origin}" is not allowed`);
      client.close(POLICY_VIOLATION_CLOSE_CODE, 'Origin not allowed');
      return;
    }
    // Nest drops unknown events silently (the WsAdapter swallows the missing handler and returns EMPTY,
    // ws-adapter.js:84-93); the ADR requires VALIDATION_ERROR instead (section 9).
    client.prependListener('message', (raw: unknown) => this.rejectUnknownEvent(client, raw));
  }

  async handleDisconnect(client: PetitBacSocket): Promise<void> {
    // Reflect the closed socket in the `connected` hash: the round engine derives the submit-then-disconnect
    // invalidation from it at round close (ADR 0002 section 6).
    if (client.pin && client.playerId) {
      const pin = client.pin;
      const playerId = client.playerId;
      await this.redis.setConnected(pin, playerId, false);
      // Option A (ADR 0002 v4): a corrector who disconnects during VALIDATION is dropped from the
      // cycle and the assignment is recomputed on the remaining connected players.
      try {
        const state = await this.redis.getState(pin);
        if (state?.status === 'VALIDATION') {
          await this.rounds.onValidationDisconnect(pin, state.roundIndex, playerId);
        }
      } catch (error) {
        this.logger.warn(`Petit Bac validation reassignment failed for ${pin}: ${describeError(error)}`);
      }
    }
    this.logger.debug(`Petit Bac client disconnected: ${describeBinding(client)}`);
  }

  // ========== HOST EVENTS ==========

  @SubscribeMessage('pb:create')
  async handleCreate(
    @ConnectedSocket() client: PetitBacSocket,
    @MessageBody() dto: PetitBacCreateDto,
  ): Promise<void> {
    const pin = await this.allocatePin();
    const hostToken = randomUUID();
    // The host plays too (T-029 AC2): they get a player id and a player token on top of the host token.
    const playerId = randomUUID();
    const playerToken = randomUUID();
    const joinedAt = Date.now();

    await this.redis.createGame(pin, {
      roundCount: dto.roundCount ?? DEFAULT_ROUND_COUNT,
      roundDurationSec: dto.roundDurationSec,
      maxPlayers: dto.maxPlayers,
      categories: dto.categories,
      hostToken,
      hostPlayerId: playerId,
    });
    await this.redis.addPlayer(pin, { id: playerId, nickname: dto.nickname, joinedAt }, nicknameKey(dto.nickname));
    await this.redis.savePlayerToken(playerToken, pin, playerId);

    client.pin = pin;
    client.isHost = true;
    client.playerId = playerId;

    // The durable record comes last: if it fails, the Redis state self-heals through its 24 h TTL,
    // whereas a dangling row would burn the PIN forever (PetitBacGame.pin is @unique).
    await this.prisma.petitBacGame.create({
      data: {
        pin,
        hostId: playerId,
        status: 'LOBBY',
        roundCount: dto.roundCount ?? DEFAULT_ROUND_COUNT,
        roundDurationSec: dto.roundDurationSec,
        maxPlayers: dto.maxPlayers,
        categories: dto.categories,
        usedLetters: [],
      },
    });

    const state = await this.requireState(pin);
    const players = await this.redis.getAllPlayers(pin);
    client.send(JSON.stringify({ event: 'pb:created', data: buildCreatedPayload(pin, hostToken, state) }));
    client.send(
      JSON.stringify({ event: 'pb:joined', data: buildJoinedPayload(pin, playerId, playerToken, dto.nickname, players) }),
    );
    this.broadcast(pin, 'pb:lobby', buildLobbyPayload(pin, state, players));
    this.logger.log(`Petit Bac game created: ${pin}`);
  }

  @SubscribeMessage('pb:host_reconnect')
  async handleHostReconnect(
    @ConnectedSocket() client: PetitBacSocket,
    @MessageBody() dto: PetitBacHostReconnectDto,
  ): Promise<void> {
    const hostData = await this.redis.getHostTokenData(dto.hostToken);
    const stored = hostData ? await this.redis.getHostToken(hostData.pin) : null;
    if (!hostData || !stored || !safeEqual(stored, dto.hostToken)) {
      throw new PetitBacError('HOST_UNAUTHORIZED', 'Unknown or expired host token');
    }

    const pin = hostData.pin;
    client.pin = pin;
    client.isHost = true;
    // The host is a player too (AC2): without this the socket could not leave or submit after a reconnect.
    client.playerId = hostData.playerId;
    await this.sendState(client, pin);
    this.logger.log(`Petit Bac host reconnected: ${pin}`);
  }

  @SubscribeMessage('pb:start')
  async handleStart(
    @ConnectedSocket() client: PetitBacSocket,
    @MessageBody() dto: PetitBacStartDto,
  ): Promise<void> {
    await this.assertHost(dto.pin, dto.hostToken);

    const state = await this.requireState(dto.pin);
    if (state.status !== 'LOBBY') {
      throw new PetitBacError('INVALID_STATE', `Game is ${state.status}, not LOBBY`);
    }
    if ((await this.redis.getPlayerCount(dto.pin)) < MIN_PLAYERS_TO_START) {
      throw new PetitBacError('NOT_ENOUGH_PLAYERS', `At least ${MIN_PLAYERS_TO_START} players are required`);
    }

    // Draw before the compare-and-set: a lost race burns one letter, which is harmless (26 letters,
    // 26 rounds) and keeps the transition a single atomic step.
    const { result, letter } = await this.redis.drawLetter(dto.pin);
    if (result !== 'OK' || !letter) {
      throw new PetitBacError('LETTERS_EXHAUSTED', 'No letter left to draw');
    }

    const durationMs = state.roundDurationSec * 1000;
    const deadline = Date.now() + durationMs;
    const started = await this.redis.compareAndSetState(
      dto.pin,
      { status: 'LOBBY' },
      { status: 'ROUND_ACTIVE', roundIndex: 0, letter, deadline },
    );
    if (!started) {
      throw new PetitBacError('INVALID_STATE', 'Another start won the race');
    }
    await this.rounds.noteRoundStarted(dto.pin, 0, letter);
    await this.redis.setRoundDeadline(dto.pin, durationMs);

    client.pin = dto.pin;
    client.isHost = true;

    const payload = buildRoundStartedPayload(state, letter);
    this.broadcast(dto.pin, 'pb:round_started', payload);
    // The server is the sole authority on the chronometer (ADR 0002 section 6): arm the close timer.
    await this.rounds.armRoundClose(dto.pin);
    this.logger.log(`Petit Bac round 0 started: ${dto.pin} (letter ${letter})`);
  }

  // ========== PLAYER EVENTS ==========

  @SubscribeMessage('pb:join')
  async handleJoin(
    @ConnectedSocket() client: PetitBacSocket,
    @MessageBody() dto: PetitBacJoinDto,
  ): Promise<void> {
    const playerId = randomUUID();
    const playerToken = randomUUID();

    const result = await this.redis.addPlayer(
      dto.pin,
      { id: playerId, nickname: dto.nickname, joinedAt: Date.now() },
      nicknameKey(dto.nickname),
    );
    if (result !== 'OK') {
      throw new PetitBacError(result, JOIN_ERROR_MESSAGES[result]);
    }
    await this.redis.savePlayerToken(playerToken, dto.pin, playerId);

    client.pin = dto.pin;
    client.playerId = playerId;

    const players = await this.redis.getAllPlayers(dto.pin);
    client.send(
      JSON.stringify({
        event: 'pb:joined',
        data: buildJoinedPayload(dto.pin, playerId, playerToken, dto.nickname, players),
      }),
    );
    await this.sendState(client, dto.pin);
    await this.broadcastLobby(dto.pin);
    this.logger.log(`Petit Bac player joined: ${dto.pin}/${playerId}`);
  }

  @SubscribeMessage('pb:reconnect')
  async handleReconnect(
    @ConnectedSocket() client: PetitBacSocket,
    @MessageBody() dto: PetitBacReconnectDto,
  ): Promise<void> {
    const data = await this.redis.getPlayerTokenData(dto.playerToken);
    if (!data) {
      throw new PetitBacError('INVALID_TOKEN', 'Unknown or expired player token');
    }

    client.pin = data.pin;
    client.playerId = data.playerId;

    await this.redis.setConnected(data.pin, data.playerId, true);
    await this.sendState(client, data.pin);
    await this.broadcastLobby(data.pin);
    // Re-arm the close timer from the Redis deadline: a reconnect is the natural place to recover a timer
    // lost to a process restart (the deadline is never trusted from memory).
    const state = await this.redis.getState(data.pin);
    if (state?.status === 'ROUND_ACTIVE') {
      await this.rounds.armRoundClose(data.pin);
    }
    // VALIDATION has no timeout anymore (ADR 0002 v4): nothing to re-arm. The assigned copy is
    // already restored by sendState above.
  }

  @SubscribeMessage('pb:leave')
  async handleLeave(
    @ConnectedSocket() client: PetitBacSocket,
    @MessageBody() dto: PetitBacLeaveDto,
  ): Promise<void> {
    if (!client.playerId || client.pin !== dto.pin) {
      throw new PetitBacError('PLAYER_NOT_FOUND', 'This socket is not bound to a player of this game');
    }

    await this.redis.setConnected(dto.pin, client.playerId, false);
    client.pin = undefined;
    client.playerId = undefined;

    await this.broadcastLobby(dto.pin);
    this.logger.log(`Petit Bac player left: ${dto.pin}`);
  }

  // ========== ROUND EVENTS (T-030) ==========

  @SubscribeMessage('pb:submit_answers')
  async handleSubmitAnswers(
    @ConnectedSocket() client: PetitBacSocket,
    @MessageBody() dto: PetitBacSubmitAnswersDto,
  ): Promise<void> {
    if (!client.playerId || client.pin !== dto.pin) {
      throw new PetitBacError('PLAYER_NOT_FOUND', 'This socket is not bound to a player of this game');
    }
    // Orchestration (freeze, round index, atomic HSETNX) lives in the round engine.
    await this.rounds.handleSubmitAnswers(dto.pin, client.playerId, dto.roundIndex, dto.answers);
  }

  @SubscribeMessage('pb:correction')
  async handleCorrection(
    @ConnectedSocket() client: PetitBacSocket,
    @MessageBody() dto: PetitBacCorrectionDto,
  ): Promise<void> {
    if (!client.playerId || client.pin !== dto.pin) {
      throw new PetitBacError('PLAYER_NOT_FOUND', 'This socket is not bound to a player of this game');
    }
    // Peer validation is the single point of control of the VALIDATION phase (T-031).
    await this.rounds.handleCorrection(dto.pin, client.playerId, dto.roundIndex, dto.corrections);
  }

  @SubscribeMessage('pb:next_round')
  async handleNextRound(
    @ConnectedSocket() client: PetitBacSocket,
    @MessageBody() dto: PetitBacNextRoundDto,
  ): Promise<void> {
    await this.assertHost(dto.pin, dto.hostToken);
    client.pin = dto.pin;
    client.isHost = true;
    await this.rounds.skipResultWait(dto.pin);
  }

  // ========== HELPERS ==========

  private async allocatePin(): Promise<string> {
    for (let attempt = 1; attempt <= PIN_ALLOCATION_ATTEMPTS; attempt++) {
      try {
        const pin = await this.identifiers.allocateRoomCode(1);
        // Both authorities must be free: the Redis live state and the durable row (unique pin).
        const [state, existing] = await Promise.all([
          this.redis.getState(pin),
          this.prisma.petitBacGame.findUnique({ where: { pin }, select: { id: true } }),
        ]);
        if (state === null && existing === null) return pin;
      } catch (error) {
        this.logger.debug(`Petit Bac PIN allocation attempt ${attempt} failed: ${describeError(error)}`);
      }
    }
    throw new PetitBacError('INTERNAL_ERROR', 'Failed to allocate a unique game PIN');
  }

  private async assertHost(pin: string, hostToken: string): Promise<void> {
    const stored = await this.redis.getHostToken(pin);
    if (!stored || !safeEqual(stored, hostToken)) {
      throw new PetitBacError('HOST_UNAUTHORIZED', 'Host token does not match this game');
    }
  }

  private async requireState(pin: string): Promise<PetitBacState> {
    const state = await this.redis.getState(pin);
    if (!state) {
      throw new PetitBacError('GAME_NOT_FOUND', 'Game not found');
    }
    return state;
  }

  private async sendState(client: PetitBacSocket, pin: string): Promise<void> {
    const state = await this.requireState(pin);
    const players = await this.redis.getAllPlayers(pin);
    const payload = buildStatePayload(state, players) as unknown as Record<string, unknown>;
    // T-037: restore player-specific data on reconnect.
    if (client.playerId) {
      if (state.status === 'ROUND_ACTIVE') {
        const answers = await this.redis.getAnswers(pin, state.roundIndex, client.playerId);
        payload.answers = answers ?? {};
        payload.submitted = answers !== null;
      } else if (state.status === 'ROUND_RESULT') {
        const last = await this.redis.getLastRoundResult(pin);
        if (last) payload.roundResult = last;
      } else if (state.status === 'FINISHED') {
        const r = await this.results.getResults(pin);
        if (r) payload.results = r;
      } else if (state.status === 'VALIDATION') {
        const targetId = await this.redis.getValidationAssignment(pin, state.roundIndex, client.playerId);
        if (targetId) {
          const roundAnswers = await this.redis.getRoundAnswers(pin, state.roundIndex);
          const targetAnswers = roundAnswers[targetId] ?? {};
          const copy = state.categories.map((categoryId) => ({
            categoryId,
            answer: targetAnswers[categoryId] ?? '',
          }));
          const deadline = await this.redis.getValidationDeadline(pin, state.roundIndex);
          payload.validationCopy = { roundIndex: state.roundIndex, copy, deadline };
        }
      }
    }
    client.send(JSON.stringify({ event: 'pb:state', data: payload }));
  }

  private async broadcastLobby(pin: string): Promise<void> {
    const state = await this.requireState(pin);
    const players = await this.redis.getAllPlayers(pin);
    this.broadcast(pin, 'pb:lobby', buildLobbyPayload(pin, state, players));
  }

  /**
   * Sends `event` to the sockets bound to `pin` only (ADR 0002 section 5). Without the `pin` filter
   * every Petit Bac socket would receive the lobby of every other game.
   */
  private broadcast(pin: string, event: string, data: unknown): void {
    const frame = JSON.stringify({ event, data });
    for (const raw of this.server.clients) {
      const client = raw as PetitBacSocket;
      if (client.readyState !== WebSocket.OPEN || client.pin !== pin) continue;
      try {
        client.send(frame);
      } catch (error) {
        this.logger.warn(`Failed to broadcast ${event}: ${describeError(error)}`);
      }
    }
  }

  /** Sends `event` to the sockets of one player only (ADR 0002 section 5, `pb:validation_assigned`). */
  private sendToPlayer(pin: string, playerId: string, event: string, data: unknown): void {
    const frame = JSON.stringify({ event, data });
    for (const raw of this.server.clients) {
      const client = raw as PetitBacSocket;
      if (client.readyState !== WebSocket.OPEN || client.pin !== pin || client.playerId !== playerId) continue;
      try {
        client.send(frame);
      } catch (error) {
        this.logger.warn(`Failed to send ${event} to ${playerId}: ${describeError(error)}`);
      }
    }
  }

  /** Answers VALIDATION_ERROR for any event the gateway does not handle (ADR 0002 section 9). */
  private rejectUnknownEvent(client: PetitBacSocket, raw: unknown): void {
    let event: unknown;
    try {
      event = (JSON.parse(String(raw)) as { event?: unknown } | null)?.event;
    } catch {
      this.sendError(client, 'Payload must be a JSON object');
      return;
    }
    if (typeof event === 'string' && PETIT_BAC_KNOWN_EVENTS.has(event)) return;
    this.sendError(client, `Unknown event: ${String(event)}`);
  }

  private sendError(client: PetitBacSocket, message: string): void {
    if (client.readyState !== WebSocket.OPEN) return;
    try {
      client.send(JSON.stringify({ event: 'error', data: { code: 'VALIDATION_ERROR', message } }));
    } catch (error) {
      this.logger.warn(`Failed to send error event: ${describeError(error)}`);
    }
  }
}

function normalizeOrigin(value: string): string {
  try {
    return new URL(value).origin;
  } catch {
    return value;
  }
}

function describeBinding(client: PetitBacSocket): string {
  if (client.isHost) return 'host';
  return client.playerId ? `player ${client.playerId}` : 'unknown';
}

function describeError(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}