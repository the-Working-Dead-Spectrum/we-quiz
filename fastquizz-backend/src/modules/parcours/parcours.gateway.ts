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
import { AddPlayerResult, ParcoursRedisService } from '../../common/redis/parcours-redis.service';
import { safeEqual } from '../../common/security/safe-equal';
import { GameIdentifierService } from '../game/game-identifier.service';
import { OpenSocketGuard } from '../game/open-socket.guard';
import { ParcoursError } from './parcours-errors';
import { ParcoursWsExceptionFilter } from './parcours-ws-exception.filter';
import {
  ParcoursCreateDto,
  ParcoursHostReconnectDto,
  ParcoursJoinDto,
  ParcoursLeaveDto,
  ParcoursReconnectDto,
  ParcoursRollDiceDto,
  ParcoursStartDto,
  PARCOURS_KNOWN_EVENTS,
  DEFAULT_AVATAR,
} from './dto/parcours-events.dto';
import {
  buildCreatedPayload,
  buildJoinedPayload,
  buildLobbyPayload,
  buildStatePayload,
} from './parcours.snapshot';
import { nicknameKey } from '../petit-bac/petit-bac-text';
import { ParcoursEngine } from './parcours.engine';
import { PARCOURS_BOARD } from './parcours-content';

export interface ParcoursSocket extends WebSocket {
  pin?: string;
  isHost?: boolean;
  playerId?: string;
}

const WS_MAX_PAYLOAD_BYTES = 16 * 1024;
const POLICY_VIOLATION_CLOSE_CODE = 1008;
const DEFAULT_FRONTEND_URL = 'http://localhost:5173';
const DEFAULT_TURN_DURATION_SEC = 45;
const PIN_ALLOCATION_ATTEMPTS = 10;

const JOIN_ERROR_MESSAGES: Record<Exclude<AddPlayerResult, 'OK'>, string> = {
  GAME_NOT_FOUND: 'Game not found',
  GAME_ALREADY_STARTED: 'This game has already started',
  ROOM_FULL: 'This game is full',
  NICKNAME_TAKEN: 'This nickname is already taken in this game',
};

/**
 * Live Parcours des défis gateway - WebSocket protocol, normative contract:
 * docs/adr/0004-parcours-defis-integration.md.
 *
 * - Transport: `ws` through WsAdapter (main.ts), path `/parcours`.
 * - Every handler error becomes the `error` event through ParcoursWsExceptionFilter.
 * - The global HTTP throttler is skipped (same rationale as the other mode gateways).
 */
@WebSocketGateway({ path: '/parcours', maxPayload: WS_MAX_PAYLOAD_BYTES })
@SkipThrottle()
@UseFilters(new ParcoursWsExceptionFilter())
@UseGuards(new OpenSocketGuard())
@UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
@Injectable()
export class ParcoursGateway implements OnGatewayConnection, OnGatewayDisconnect, OnModuleDestroy {
  @WebSocketServer()
  server: Server;

  private readonly logger = new Logger(ParcoursGateway.name);
  private readonly allowedOrigin: string;

  constructor(
    private readonly redis: ParcoursRedisService,
    private readonly identifiers: GameIdentifierService,
    private readonly engine: ParcoursEngine,
    configService: ConfigService,
  ) {
    this.allowedOrigin = normalizeOrigin(configService.get<string>('app.frontendUrl') || DEFAULT_FRONTEND_URL);
    this.engine.setBroadcaster((pin, event, data) => this.broadcast(pin, event, data));
    this.engine.setPlayerSender((pin, playerId, event, data) => this.sendToPlayer(pin, playerId, event, data));
  }

  onModuleDestroy(): void {
    this.engine.dispose();
    this.logger.debug('Parcours gateway destroyed');
  }

  // ========== CONNECTION HANDLING ==========

  handleConnection(client: ParcoursSocket, request?: IncomingMessage): void {
    const origin = request?.headers?.origin;
    if (origin !== undefined && normalizeOrigin(origin) !== this.allowedOrigin) {
      this.logger.warn(`Parcours connection refused: origin "${origin}" not allowed`);
      client.close(POLICY_VIOLATION_CLOSE_CODE, 'Origin not allowed');
      return;
    }
    client.prependListener('message', (raw: unknown) => this.rejectUnknownEvent(client, raw));
  }

  async handleDisconnect(client: ParcoursSocket): Promise<void> {
    if (client.pin && client.playerId) {
      const pin = client.pin;
      const playerId = client.playerId;
      await this.redis.setConnected(pin, playerId, false);
      try {
        await this.engine.onPlayerDisconnect(pin, playerId);
      } catch (error) {
        this.logger.warn(`Parcours disconnect handling failed for ${pin}: ${describeError(error)}`);
      }
    }
    this.logger.debug(`Parcours client disconnected: ${describeBinding(client)}`);
  }

  // ========== HOST EVENTS ==========

  @SubscribeMessage('pc:create')
  async handleCreate(
    @ConnectedSocket() client: ParcoursSocket,
    @MessageBody() dto: ParcoursCreateDto,
  ): Promise<void> {
    const pin = await this.allocatePin();
    const hostToken = randomUUID();
    const playerId = randomUUID();
    const playerToken = randomUUID();
    const turnDurationSec = dto.turnDurationSec ?? DEFAULT_TURN_DURATION_SEC;

    await this.redis.createGame(pin, {
      maxPlayers: dto.maxPlayers,
      turnDurationSec,
      hostToken,
      hostPlayerId: playerId,
    });
    await this.redis.addPlayer(
      pin,
      { id: playerId, nickname: dto.nickname, joinedAt: Date.now(), position: 1, score: 0, avatar: dto.avatar ?? DEFAULT_AVATAR },
      nicknameKey(dto.nickname),
    );
    await this.redis.savePlayerToken(playerToken, pin, playerId);

    client.pin = pin;
    client.isHost = true;
    client.playerId = playerId;

    const state = await this.requireState(pin);
    const players = await this.redis.getAllPlayers(pin);
    client.send(JSON.stringify({ event: 'pc:created', data: buildCreatedPayload(pin, hostToken, state) }));
    client.send(
      JSON.stringify({ event: 'pc:joined', data: buildJoinedPayload(pin, playerId, playerToken, dto.nickname, players) }),
    );
    this.broadcast(pin, 'pc:lobby', buildLobbyPayload(pin, state, players));
    this.logger.log(`Parcours game created: ${pin}`);
  }

  @SubscribeMessage('pc:host_reconnect')
  async handleHostReconnect(
    @ConnectedSocket() client: ParcoursSocket,
    @MessageBody() dto: ParcoursHostReconnectDto,
  ): Promise<void> {
    const hostData = await this.redis.getHostTokenData(dto.hostToken);
    const stored = hostData ? await this.redis.getHostToken(hostData.pin) : null;
    if (!hostData || !stored || !safeEqual(stored, dto.hostToken)) {
      throw new ParcoursError('HOST_UNAUTHORIZED', 'Unknown or expired host token');
    }
    client.pin = hostData.pin;
    client.isHost = true;
    client.playerId = hostData.playerId;
    await this.sendState(client, hostData.pin);
    this.logger.log(`Parcours host reconnected: ${hostData.pin}`);
  }

  @SubscribeMessage('pc:start')
  async handleStart(
    @ConnectedSocket() client: ParcoursSocket,
    @MessageBody() dto: ParcoursStartDto,
  ): Promise<void> {
    await this.assertHost(dto.pin, dto.hostToken);
    await this.engine.startGame(dto.pin);
    client.pin = dto.pin;
    client.isHost = true;
    this.logger.log(`Parcours game started: ${dto.pin}`);
  }

  // ========== PLAYER EVENTS ==========

  @SubscribeMessage('pc:roll_dice')
  async handleRollDice(
    @ConnectedSocket() client: ParcoursSocket,
    @MessageBody() dto: ParcoursRollDiceDto,
  ): Promise<void> {
    if (!client.playerId || client.pin !== dto.pin) {
      throw new ParcoursError('PLAYER_NOT_FOUND', 'This socket is not bound to a player of this game');
    }
    await this.engine.rollDice(dto.pin, client.playerId);
    this.logger.log(`Parcours roll requested: ${dto.pin}/${client.playerId}`);
  }

  @SubscribeMessage('pc:join')
  async handleJoin(
    @ConnectedSocket() client: ParcoursSocket,
    @MessageBody() dto: ParcoursJoinDto,
  ): Promise<void> {
    const playerId = randomUUID();
    const playerToken = randomUUID();
    await this.requireState(dto.pin);

    const result = await this.redis.addPlayer(
      dto.pin,
      { id: playerId, nickname: dto.nickname, joinedAt: Date.now(), position: 1, score: 0, avatar: dto.avatar ?? DEFAULT_AVATAR },
      nicknameKey(dto.nickname),
    );
    if (result !== 'OK') throw new ParcoursError(result, JOIN_ERROR_MESSAGES[result]);
    await this.redis.savePlayerToken(playerToken, dto.pin, playerId);

    client.pin = dto.pin;
    client.playerId = playerId;

    const players = await this.redis.getAllPlayers(dto.pin);
    client.send(
      JSON.stringify({ event: 'pc:joined', data: buildJoinedPayload(dto.pin, playerId, playerToken, dto.nickname, players) }),
    );
    await this.sendState(client, dto.pin);
    this.broadcastLobby(dto.pin);
    this.logger.log(`Parcours player joined: ${dto.pin}/${playerId}`);
  }

  @SubscribeMessage('pc:reconnect')
  async handleReconnect(
    @ConnectedSocket() client: ParcoursSocket,
    @MessageBody() dto: ParcoursReconnectDto,
  ): Promise<void> {
    const data = await this.redis.getPlayerTokenData(dto.playerToken);
    if (!data) throw new ParcoursError('INVALID_TOKEN', 'Unknown or expired player token');
    client.pin = data.pin;
    client.playerId = data.playerId;
    await this.redis.setConnected(data.pin, data.playerId, true);
    await this.sendState(client, data.pin);
    this.broadcastLobby(data.pin);
    this.logger.log(`Parcours player reconnected: ${data.pin}/${data.playerId}`);
  }

  @SubscribeMessage('pc:leave')
  async handleLeave(
    @ConnectedSocket() client: ParcoursSocket,
    @MessageBody() dto: ParcoursLeaveDto,
  ): Promise<void> {
    if (!client.playerId || client.pin !== dto.pin) {
      throw new ParcoursError('PLAYER_NOT_FOUND', 'This socket is not bound to a player of this game');
    }
    await this.redis.setConnected(dto.pin, client.playerId, false);
    client.pin = undefined;
    client.playerId = undefined;
    this.broadcastLobby(dto.pin);
    this.logger.log(`Parcours player left: ${dto.pin}`);
  }

  // ========== HELPERS ==========

  private async allocatePin(): Promise<string> {
    for (let attempt = 1; attempt <= PIN_ALLOCATION_ATTEMPTS; attempt++) {
      try {
        const pin = await this.identifiers.allocateRoomCode(1);
        if ((await this.redis.getState(pin)) === null) return pin;
      } catch (error) {
        this.logger.debug(`Parcours PIN allocation attempt ${attempt} failed: ${describeError(error)}`);
      }
    }
    throw new ParcoursError('INTERNAL_ERROR', 'Failed to allocate a unique game PIN');
  }

  private async assertHost(pin: string, hostToken: string): Promise<void> {
    const stored = await this.redis.getHostToken(pin);
    if (!stored || !safeEqual(stored, hostToken)) {
      throw new ParcoursError('HOST_UNAUTHORIZED', 'Host token does not match this game');
    }
  }

  private async requireState(pin: string) {
    const state = await this.redis.getState(pin);
    if (!state) throw new ParcoursError('GAME_NOT_FOUND', 'Game not found');
    return state;
  }

  private async sendState(client: ParcoursSocket, pin: string): Promise<void> {
    const state = await this.requireState(pin);
    const players = await this.redis.getAllPlayers(pin);
    client.send(JSON.stringify({ event: 'pc:state', data: buildStatePayload(state, players, PARCOURS_BOARD) }));
  }

  private broadcastLobby(pin: string): Promise<void> {
    return this.requireState(pin).then((state) =>
      this.redis.getAllPlayers(pin).then((players) => {
        this.broadcast(pin, 'pc:lobby', buildLobbyPayload(pin, state, players));
      }),
    );
  }

  private broadcast(pin: string, event: string, data: unknown): void {
    const frame = JSON.stringify({ event, data });
    for (const raw of this.server.clients) {
      const client = raw as ParcoursSocket;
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
      const client = raw as ParcoursSocket;
      if (client.readyState !== WebSocket.OPEN || client.pin !== pin || client.playerId !== playerId) continue;
      try {
        client.send(frame);
      } catch (error) {
        this.logger.warn(`Failed to send ${event} to ${playerId}: ${describeError(error)}`);
      }
    }
  }

  private rejectUnknownEvent(client: ParcoursSocket, raw: unknown): void {
    let event: unknown;
    try {
      event = (JSON.parse(String(raw)) as { event?: unknown } | null)?.event;
    } catch {
      this.sendError(client, 'Payload must be a JSON object');
      return;
    }
    if (typeof event === 'string' && PARCOURS_KNOWN_EVENTS.has(event)) return;
    this.sendError(client, `Unknown event: ${String(event)}`);
  }

  private sendError(client: ParcoursSocket, message: string): void {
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

function describeBinding(client: ParcoursSocket): string {
  if (client.isHost) return 'host';
  return client.playerId ? `player ${client.playerId}` : 'unknown';
}

function describeError(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}