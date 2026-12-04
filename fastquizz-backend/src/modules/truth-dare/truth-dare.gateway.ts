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
import { AddPlayerResult, TruthDareRedisService } from '../../common/redis/truth-dare-redis.service';
import { safeEqual } from '../../common/security/safe-equal';
import { GameIdentifierService } from '../game/game-identifier.service';
import { OpenSocketGuard } from '../game/open-socket.guard';
import { TruthDareError } from './truth-dare-errors';
import { TruthDareWsExceptionFilter } from './truth-dare-ws-exception.filter';
import {
  TruthDareChooseDto,
  TruthDareCreateDto,
  TruthDareHostActionDto,
  TruthDareHostReconnectDto,
  TruthDareJoinDto,
  TruthDareLeaveDto,
  TruthDareReconnectDto,
  TruthDareTurnActionDto,
  TRUTH_DARE_KNOWN_EVENTS,
} from './dto/truth-dare-events.dto';
import {
  buildCreatedPayload,
  buildJoinedPayload,
  buildLobbyPayload,
  buildStatePayload,
} from './truth-dare.snapshot';
import { nicknameKey } from '../petit-bac/petit-bac-text';
import { TruthDareEngine } from './truth-dare.engine';
import { TruthDareCategory, TruthDareSettings } from './truth-dare-content';
import { buildDeck } from './truth-dare-rules';

/** Socket enriched with the Truth or Dare binding (set by create / join / reconnect). */
export interface TruthDareSocket extends WebSocket {
  pin?: string;
  isHost?: boolean;
  playerId?: string;
}

const WS_MAX_PAYLOAD_BYTES = 16 * 1024;
const POLICY_VIOLATION_CLOSE_CODE = 1008;
const DEFAULT_FRONTEND_URL = 'http://localhost:5173';
const DEFAULT_JOKERS = 1;
const PIN_ALLOCATION_ATTEMPTS = 10;

const JOIN_ERROR_MESSAGES: Record<Exclude<AddPlayerResult, 'OK'>, string> = {
  GAME_NOT_FOUND: 'Game not found',
  GAME_ALREADY_STARTED: 'This game has already started',
  ROOM_FULL: 'This game is full',
  NICKNAME_TAKEN: 'This nickname is already taken in this game',
};

/**
 * Live Truth or Dare gateway - WebSocket protocol, normative contract: docs/adr/0003-truth-dare-integration.md.
 *
 * - Transport: `ws` through WsAdapter (main.ts), path `/truth-dare` (WsAdapter has no namespaces).
 * - Every handler error becomes the `error` event through TruthDareWsExceptionFilter.
 * - The global HTTP throttler is skipped (same rationale as the quiz / Petit Bac gateways).
 */
@WebSocketGateway({ path: '/truth-dare', maxPayload: WS_MAX_PAYLOAD_BYTES })
@SkipThrottle()
@UseFilters(new TruthDareWsExceptionFilter())
@UseGuards(new OpenSocketGuard())
@UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
@Injectable()
export class TruthDareGateway implements OnGatewayConnection, OnGatewayDisconnect, OnModuleDestroy {
  @WebSocketServer()
  server: Server;

  private readonly logger = new Logger(TruthDareGateway.name);
  private readonly allowedOrigin: string;

  constructor(
    private readonly redis: TruthDareRedisService,
    private readonly identifiers: GameIdentifierService,
    private readonly engine: TruthDareEngine,
    configService: ConfigService,
  ) {
    this.allowedOrigin = normalizeOrigin(configService.get<string>('app.frontendUrl') || DEFAULT_FRONTEND_URL);
    this.engine.setBroadcaster((pin, event, data) => this.broadcast(pin, event, data));
    this.engine.setPlayerSender((pin, playerId, event, data) => this.sendToPlayer(pin, playerId, event, data));
  }

  onModuleDestroy(): void {
    this.engine.dispose();
    this.logger.debug('Truth or Dare gateway destroyed');
  }

  // ========== CONNECTION HANDLING ==========

  handleConnection(client: TruthDareSocket, request?: IncomingMessage): void {
    const origin = request?.headers?.origin;
    if (origin !== undefined && normalizeOrigin(origin) !== this.allowedOrigin) {
      this.logger.warn(`Truth or Dare connection refused: origin "${origin}" not allowed`);
      client.close(POLICY_VIOLATION_CLOSE_CODE, 'Origin not allowed');
      return;
    }
    client.prependListener('message', (raw: unknown) => this.rejectUnknownEvent(client, raw));
  }

  async handleDisconnect(client: TruthDareSocket): Promise<void> {
    if (client.pin && client.playerId) {
      const pin = client.pin;
      const playerId = client.playerId;
      await this.redis.setConnected(pin, playerId, false);
      try {
        await this.engine.onPlayerDisconnect(pin, playerId);
      } catch (error) {
        this.logger.warn(`Truth or Dare disconnect handling failed for ${pin}: ${describeError(error)}`);
      }
    }
    this.logger.debug(`Truth or Dare client disconnected: ${describeBinding(client)}`);
  }

  // ========== HOST EVENTS ==========

  @SubscribeMessage('td:create')
  async handleCreate(
    @ConnectedSocket() client: TruthDareSocket,
    @MessageBody() dto: TruthDareCreateDto,
  ): Promise<void> {
    const pin = await this.allocatePin();
    const hostToken = randomUUID();
    const playerId = randomUUID();
    const playerToken = randomUUID();
    const jokersPerPlayer = dto.jokersPerPlayer ?? DEFAULT_JOKERS;

    // The challenges must derive from the host's category / intensity choices (docs/truth-dare.md
    // section 6): refuse a room whose selection would leave a type with no challenge to draw.
    const settings: TruthDareSettings = {
      minPlayers: dto.minPlayers,
      maxPlayers: dto.maxPlayers,
      turnCount: dto.turnCount,
      turnDurationSec: dto.turnDurationSec,
      maxIntensity: dto.maxIntensity,
      categories: dto.categories as TruthDareCategory[],
      jokersPerPlayer,
    };
    if (buildDeck('ACTION', settings).length === 0 || buildDeck('VERITE', settings).length === 0) {
      throw new TruthDareError(
        'VALIDATION_ERROR',
        'No challenge is available for these categories and intensity — add a category or raise the intensity',
      );
    }

    await this.redis.createGame(pin, {
      minPlayers: dto.minPlayers,
      maxPlayers: dto.maxPlayers,
      turnCount: dto.turnCount,
      turnDurationSec: dto.turnDurationSec,
      maxIntensity: dto.maxIntensity,
      categories: dto.categories as TruthDareCategory[],
      jokersPerPlayer,
      hostToken,
      hostPlayerId: playerId,
    });
    await this.redis.addPlayer(
      pin,
      { id: playerId, nickname: dto.nickname, joinedAt: Date.now() },
      nicknameKey(dto.nickname),
      jokersPerPlayer,
    );
    await this.redis.savePlayerToken(playerToken, pin, playerId);

    client.pin = pin;
    client.isHost = true;
    client.playerId = playerId;

    const state = await this.requireState(pin);
    const players = await this.redis.getAllPlayers(pin);
    client.send(JSON.stringify({ event: 'td:created', data: buildCreatedPayload(pin, hostToken, state) }));
    client.send(
      JSON.stringify({ event: 'td:joined', data: buildJoinedPayload(pin, playerId, playerToken, dto.nickname, players) }),
    );
    this.broadcast(pin, 'td:lobby', buildLobbyPayload(pin, state, players));
    this.logger.log(`Truth or Dare game created: ${pin}`);
  }

  @SubscribeMessage('td:host_reconnect')
  async handleHostReconnect(
    @ConnectedSocket() client: TruthDareSocket,
    @MessageBody() dto: TruthDareHostReconnectDto,
  ): Promise<void> {
    const hostData = await this.redis.getHostTokenData(dto.hostToken);
    const stored = hostData ? await this.redis.getHostToken(hostData.pin) : null;
    if (!hostData || !stored || !safeEqual(stored, dto.hostToken)) {
      throw new TruthDareError('HOST_UNAUTHORIZED', 'Unknown or expired host token');
    }
    client.pin = hostData.pin;
    client.isHost = true;
    client.playerId = hostData.playerId;
    await this.sendState(client, hostData.pin);
    this.logger.log(`Truth or Dare host reconnected: ${hostData.pin}`);
  }

  @SubscribeMessage('td:start')
  async handleStart(
    @ConnectedSocket() client: TruthDareSocket,
    @MessageBody() dto: TruthDareHostActionDto,
  ): Promise<void> {
    await this.assertHost(dto.pin, dto.hostToken);
    await this.engine.startGame(dto.pin);
    client.pin = dto.pin;
    client.isHost = true;
    this.logger.log(`Truth or Dare game started: ${dto.pin}`);
  }

  @SubscribeMessage('td:stop')
  async handleStop(
    @ConnectedSocket() client: TruthDareSocket,
    @MessageBody() dto: TruthDareHostActionDto,
  ): Promise<void> {
    await this.assertHost(dto.pin, dto.hostToken);
    await this.engine.stopGame(dto.pin);
    client.pin = dto.pin;
    client.isHost = true;
    this.logger.log(`Truth or Dare game stopped: ${dto.pin}`);
  }

  // ========== PLAYER EVENTS ==========

  @SubscribeMessage('td:join')
  async handleJoin(
    @ConnectedSocket() client: TruthDareSocket,
    @MessageBody() dto: TruthDareJoinDto,
  ): Promise<void> {
    const playerId = randomUUID();
    const playerToken = randomUUID();
    const state = await this.requireState(dto.pin);

    const result = await this.redis.addPlayer(
      dto.pin,
      { id: playerId, nickname: dto.nickname, joinedAt: Date.now() },
      nicknameKey(dto.nickname),
      state.jokersPerPlayer,
    );
    if (result !== 'OK') {
      throw new TruthDareError(result, JOIN_ERROR_MESSAGES[result]);
    }
    await this.redis.savePlayerToken(playerToken, dto.pin, playerId);

    client.pin = dto.pin;
    client.playerId = playerId;

    const players = await this.redis.getAllPlayers(dto.pin);
    client.send(
      JSON.stringify({ event: 'td:joined', data: buildJoinedPayload(dto.pin, playerId, playerToken, dto.nickname, players) }),
    );
    await this.sendState(client, dto.pin);
    this.broadcastLobby(dto.pin);
    this.logger.log(`Truth or Dare player joined: ${dto.pin}/${playerId}`);
  }

  @SubscribeMessage('td:reconnect')
  async handleReconnect(
    @ConnectedSocket() client: TruthDareSocket,
    @MessageBody() dto: TruthDareReconnectDto,
  ): Promise<void> {
    const data = await this.redis.getPlayerTokenData(dto.playerToken);
    if (!data) {
      throw new TruthDareError('INVALID_TOKEN', 'Unknown or expired player token');
    }
    client.pin = data.pin;
    client.playerId = data.playerId;
    await this.redis.setConnected(data.pin, data.playerId, true);
    await this.sendState(client, data.pin);
    this.broadcastLobby(data.pin);
    this.logger.log(`Truth or Dare player reconnected: ${data.pin}/${data.playerId}`);
  }

  @SubscribeMessage('td:choose')
  async handleChoose(
    @ConnectedSocket() client: TruthDareSocket,
    @MessageBody() dto: TruthDareChooseDto,
  ): Promise<void> {
    this.assertPlayer(client, dto.pin);
    await this.engine.handleChoose(dto.pin, client.playerId!, dto.turnIndex, dto.choice);
  }

  @SubscribeMessage('td:complete')
  async handleComplete(
    @ConnectedSocket() client: TruthDareSocket,
    @MessageBody() dto: TruthDareTurnActionDto,
  ): Promise<void> {
    this.assertPlayer(client, dto.pin);
    await this.engine.handleComplete(dto.pin, client.playerId!, dto.turnIndex);
  }

  @SubscribeMessage('td:pass')
  async handlePass(
    @ConnectedSocket() client: TruthDareSocket,
    @MessageBody() dto: TruthDareTurnActionDto,
  ): Promise<void> {
    this.assertPlayer(client, dto.pin);
    await this.engine.handlePass(dto.pin, client.playerId!, dto.turnIndex);
  }

  @SubscribeMessage('td:leave')
  async handleLeave(
    @ConnectedSocket() client: TruthDareSocket,
    @MessageBody() dto: TruthDareLeaveDto,
  ): Promise<void> {
    if (!client.playerId || client.pin !== dto.pin) {
      throw new TruthDareError('PLAYER_NOT_FOUND', 'This socket is not bound to a player of this game');
    }
    await this.redis.setConnected(dto.pin, client.playerId, false);
    client.pin = undefined;
    client.playerId = undefined;
    this.broadcastLobby(dto.pin);
    this.logger.log(`Truth or Dare player left: ${dto.pin}`);
  }

  // ========== HELPERS ==========

  private assertPlayer(client: TruthDareSocket, pin: string): void {
    if (!client.playerId || client.pin !== pin) {
      throw new TruthDareError('PLAYER_NOT_FOUND', 'This socket is not bound to a player of this game');
    }
  }

  private async allocatePin(): Promise<string> {
    for (let attempt = 1; attempt <= PIN_ALLOCATION_ATTEMPTS; attempt++) {
      try {
        const pin = await this.identifiers.allocateRoomCode(1);
        // Redis is the only authority for Truth or Dare (no durable row): the PIN is free when no live state exists.
        if ((await this.redis.getState(pin)) === null) return pin;
      } catch (error) {
        this.logger.debug(`Truth or Dare PIN allocation attempt ${attempt} failed: ${describeError(error)}`);
      }
    }
    throw new TruthDareError('INTERNAL_ERROR', 'Failed to allocate a unique game PIN');
  }

  private async assertHost(pin: string, hostToken: string): Promise<void> {
    const stored = await this.redis.getHostToken(pin);
    if (!stored || !safeEqual(stored, hostToken)) {
      throw new TruthDareError('HOST_UNAUTHORIZED', 'Host token does not match this game');
    }
  }

  private async requireState(pin: string) {
    const state = await this.redis.getState(pin);
    if (!state) throw new TruthDareError('GAME_NOT_FOUND', 'Game not found');
    return state;
  }

  private async sendState(client: TruthDareSocket, pin: string): Promise<void> {
    const state = await this.requireState(pin);
    const players = await this.redis.getAllPlayers(pin);
    client.send(JSON.stringify({ event: 'td:state', data: buildStatePayload(state, players) }));
  }

  private broadcastLobby(pin: string): Promise<void> {
    return this.requireState(pin).then((state) =>
      this.redis.getAllPlayers(pin).then((players) => {
        this.broadcast(pin, 'td:lobby', buildLobbyPayload(pin, state, players));
      }),
    );
  }

  private broadcast(pin: string, event: string, data: unknown): void {
    const frame = JSON.stringify({ event, data });
    for (const raw of this.server.clients) {
      const client = raw as TruthDareSocket;
      if (client.readyState !== WebSocket.OPEN || client.pin !== pin) continue;
      try {
        client.send(frame);
      } catch (error) {
        this.logger.warn(`Failed to broadcast ${event}: ${describeError(error)}`);
      }
    }
  }

  private sendToPlayer(pin: string, playerId: string, event: string, data: unknown): void {
    const frame = JSON.stringify({ event, data });
    for (const raw of this.server.clients) {
      const client = raw as TruthDareSocket;
      if (client.readyState !== WebSocket.OPEN || client.pin !== pin || client.playerId !== playerId) continue;
      try {
        client.send(frame);
      } catch (error) {
        this.logger.warn(`Failed to send ${event} to ${playerId}: ${describeError(error)}`);
      }
    }
  }

  private rejectUnknownEvent(client: TruthDareSocket, raw: unknown): void {
    let event: unknown;
    try {
      event = (JSON.parse(String(raw)) as { event?: unknown } | null)?.event;
    } catch {
      this.sendError(client, 'Payload must be a JSON object');
      return;
    }
    if (typeof event === 'string' && TRUTH_DARE_KNOWN_EVENTS.has(event)) return;
    this.sendError(client, `Unknown event: ${String(event)}`);
  }

  private sendError(client: TruthDareSocket, message: string): void {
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

function describeBinding(client: TruthDareSocket): string {
  if (client.isHost) return 'host';
  return client.playerId ? `player ${client.playerId}` : 'unknown';
}

function describeError(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}