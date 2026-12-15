// Parcours des défis store (ADR 0004, Phase 1). Built on the existing WebSocket manager.

import { writable, derived, get } from 'svelte/store';
import { browser } from '$app/environment';
import {
  createWebSocketManager,
  destroyWebSocketManager,
  getGameSocketUrl,
  type WebSocketManager,
} from '$lib/utils/websocket';

const PC_TOKEN_PREFIX = 'pc_host_token_';
const PC_PLAYER_TOKEN_KEY = 'pc_player_token';
const PC_PLAYER_PIN_KEY = 'pc_player_pin';
const PC_PLAYER_NICKNAME_KEY = 'pc_player_nickname';

function storageGet(key: string): string | null {
  if (!browser) return null;
  try { return localStorage.getItem(key); } catch { return null; }
}
function storageSet(key: string, value: string): void {
  if (!browser) return;
  try { localStorage.setItem(key, value); } catch {}
}
function storageRemove(key: string): void {
  if (!browser) return;
  try { localStorage.removeItem(key); } catch {}
}

export function getStoredPcHostToken(pin: string): string | null { return storageGet(PC_TOKEN_PREFIX + pin); }
export function storePcHostToken(pin: string, token: string): void { storageSet(PC_TOKEN_PREFIX + pin, token); }
export function clearPcHostToken(pin: string): void { storageRemove(PC_TOKEN_PREFIX + pin); }

export interface PcStoredPlayerSession { playerToken: string; pin: string; nickname: string; }
export function getStoredPcPlayerSession(): PcStoredPlayerSession | null {
  const playerToken = storageGet(PC_PLAYER_TOKEN_KEY);
  const pin = storageGet(PC_PLAYER_PIN_KEY);
  if (!playerToken || !pin) return null;
  return { playerToken, pin, nickname: storageGet(PC_PLAYER_NICKNAME_KEY) ?? '' };
}
function storePlayerSession(s: PcStoredPlayerSession): void {
  storageSet(PC_PLAYER_TOKEN_KEY, s.playerToken);
  storageSet(PC_PLAYER_PIN_KEY, s.pin);
  storageSet(PC_PLAYER_NICKNAME_KEY, s.nickname);
}
export function clearStoredPcPlayerSession(): void {
  storageRemove(PC_PLAYER_TOKEN_KEY);
  storageRemove(PC_PLAYER_PIN_KEY);
  storageRemove(PC_PLAYER_NICKNAME_KEY);
}

export interface PcPublicPlayer { id: string; nickname: string; connected: boolean; position: number; score: number; avatar: string; inPrison: boolean; }
export interface PcPublicQuestion { id: string; prompt: string; choices: string[]; }
export interface PcCurrentQuestion { playerId: string; question: PcPublicQuestion; deadline: number; }
export interface PcSettings { maxPlayers: number; turnDurationSec: number; }
export interface PcCell { id: string; number: number; type: string; position: { x: number; y: number }; }

export type PcStatus = 'WAITING' | 'IN_PROGRESS' | 'FINISHED';
export type PcTurnPhase =
  | 'TURN_START' | 'POWER_SELECTION' | 'DICE_ROLL' | 'MOVING' | 'RESOLVING'
  | 'WAITING_FOR_ANSWER' | 'WAITING_FOR_CHALLENGE' | 'WAITING_FOR_DUEL' | 'TURN_END';

export interface PcGameState {
  pin: string | null;
  status: PcStatus;
  settings: PcSettings | null;
  players: PcPublicPlayer[];
  board: PcCell[];
  order: string[];
  playerId: string | null;
  playerToken: string | null;
  nickname: string | null;
  isHost: boolean;
  hostToken: string | null;
  isConnected: boolean;
  isReconnecting: boolean;
  error: string | null;
  fatal: { code: string; message: string } | null;
  turnIndex: number;
  currentPlayerId: string | null;
  turnPhase: PcTurnPhase;
  deadline: number;
  timeRemaining: number;
  winnerId: string | null;
  lastDice: { playerId: string; value: number } | null;
  currentQuestion: PcCurrentQuestion | null;
}

function initial(): PcGameState {
  return {
    pin: null, status: 'WAITING', settings: null, players: [], board: [], order: [],
    playerId: null, playerToken: null, nickname: null, isHost: false, hostToken: null,
    isConnected: false, isReconnecting: false, error: null, fatal: null,
    turnIndex: -1, currentPlayerId: null, turnPhase: 'TURN_START', deadline: 0, timeRemaining: 0,
    winnerId: null, lastDice: null, currentQuestion: null,
  };
}

export function createParcoursStore() {
  const store = writable<PcGameState>(initial());
  const { subscribe, set, update } = store;
  let ws: WebSocketManager | null = null;
  let hostToken: string | null = null;
  let pendingCreate: any = null;
  let pendingJoin: any = null;

  const clock = {
    timer: null as any,
    start(ms: number) {
      this.stop();
      const deadline = Date.now() + ms;
      const tick = () => {
        const r = Math.max(0, deadline - Date.now());
        update((s) => ({ ...s, timeRemaining: r }));
        if (r <= 0) this.stop();
      };
      tick();
      this.timer = setInterval(tick, 250);
    },
    stop() { if (this.timer) { clearInterval(this.timer); this.timer = null; } },
  };

  function teardown() { clock.stop(); if (ws) { destroyWebSocketManager(ws); ws = null; } }

  function open() {
    teardown();
    const manager = createWebSocketManager({
      url: getGameSocketUrl().replace('/game', '/parcours'),
      identify: () => {
        const s = get(store);
        if (s.pin && hostToken) return { event: 'pc:host_reconnect', data: { hostToken } } as any;
        if (pendingCreate) return { event: 'pc:create', data: pendingCreate } as any;
        if (s.playerToken) return { event: 'pc:reconnect', data: { playerToken: s.playerToken } } as any;
        if (pendingJoin) return { event: 'pc:join', data: pendingJoin } as any;
        return null;
      },
      onOpen: () => update((s) => ({ ...s, isConnected: true, isReconnecting: false })),
      onClose: (_e, willReconnect) => update((s) => ({ ...s, isConnected: false, isReconnecting: willReconnect })),
    });
    ws = manager;
    const on = (ev: string, h: (d: any) => void) => (manager as any).on(ev, h);

    on('pc:created', (data: any) => {
      hostToken = data.hostToken;
      pendingCreate = null;
      if (data.pin) storePcHostToken(data.pin, data.hostToken);
      update((s) => ({ ...s, pin: data.pin, status: data.status as PcStatus, settings: data.settings, isHost: true }));
    });
    on('pc:joined', (data: any) => {
      pendingJoin = null;
      storePlayerSession({ playerToken: data.playerToken, pin: data.pin, nickname: data.nickname });
      update((s) => ({ ...s, pin: data.pin, playerId: data.playerId, playerToken: data.playerToken, nickname: data.nickname, players: data.players, isConnected: true }));
    });
    on('pc:state', (data: any) => {
      console.log('[Parcours] pc:state', { status: data.status, turnIndex: data.turnIndex, players: data.players?.map((p: any) => ({ id: p.id, position: p.position })) });
      update((s) => ({
        ...s, status: data.status as PcStatus, turnIndex: data.turnIndex, currentPlayerId: data.currentPlayerId,
        turnPhase: data.turnPhase as PcTurnPhase, deadline: data.deadline, players: data.players, board: data.board,
      }));
      if (data.status === 'IN_PROGRESS' && data.deadline) clock.start(Math.max(0, data.deadline - data.serverTime));
      else clock.stop();
    });
    on('pc:lobby', (data: any) => {
      update((s) => ({ ...s, pin: data.pin, settings: data.settings, players: data.players }));
    });
    on('pc:started', (data: any) => {
      update((s) => ({ ...s, status: 'IN_PROGRESS', order: data.order, players: data.players }));
    });
    on('pc:turn_start', (data: any) => {
      update((s) => ({ ...s, status: 'IN_PROGRESS', turnIndex: data.turnIndex, currentPlayerId: data.currentPlayerId, turnPhase: data.phase as PcTurnPhase, deadline: data.deadline }));
      if (data.deadline) clock.start(Math.max(0, data.deadline - data.serverTime));
    });
    on('pc:dice_result', (data: any) => {
      console.log('[Parcours] pc:dice_result', data);
      update((s) => ({ ...s, lastDice: { playerId: data.playerId, value: data.value } }));
    });
    on('pc:player_moved', (data: any) => {
      console.log('[Parcours] pc:player_moved', data);
      update((s) => ({
        ...s,
        players: s.players.map((p) => (p.id === data.playerId ? { ...p, position: data.to } : p)),
      }));
    });
    on('pc:turn_end', (data: any) => {
      clock.stop();
      update((s) => ({ ...s, turnPhase: 'TURN_END' }));
    });
    on('pc:game_finished', (data: any) => {
      clock.stop();
      update((s) => ({ ...s, status: 'FINISHED', winnerId: data.winnerId, players: data.players ?? s.players, currentQuestion: null }));
    });
    on('pc:imprisoned', (data: any) => {
      console.log('[Parcours] pc:imprisoned', data);
      update((s) => ({ ...s, players: s.players.map((p) => (p.id === data.playerId ? { ...p, inPrison: true } : p)) }));
    });
    on('pc:released', (data: any) => {
      console.log('[Parcours] pc:released', data);
      update((s) => ({ ...s, players: s.players.map((p) => (p.id === data.playerId ? { ...p, inPrison: false } : p)), currentQuestion: null }));
    });
    on('pc:question', (data: any) => {
      console.log('[Parcours] pc:question', data);
      update((s) => ({ ...s, currentQuestion: { playerId: data.playerId, question: data.question, deadline: data.deadline } }));
      if (data.deadline) clock.start(Math.max(0, data.deadline - (data.serverTime ?? Date.now())));
    });
    on('pc:answer_result', (data: any) => {
      console.log('[Parcours] pc:answer_result', data);
      update((s) => ({ ...s, currentQuestion: null }));
    });
    on('error', (e: any) => {
      const code = e?.code;
      if (code === 'GAME_NOT_FOUND' || code === 'HOST_UNAUTHORIZED' || code === 'INVALID_TOKEN') {
        const s = get(store);
        if (s.pin) clearPcHostToken(s.pin);
        hostToken = null; pendingCreate = null; pendingJoin = null; teardown();
        update((st) => ({ ...st, isConnected: false, isReconnecting: false, fatal: { code, message: e?.message || 'Erreur' } }));
      } else {
        update((st) => ({ ...st, error: e?.message || 'Erreur' }));
      }
    });

    manager.connect();
  }

  function createGame(settings: PcSettings & { nickname: string; avatar?: string }) {
    set(initial());
    hostToken = null;
    const { nickname, ...rest } = settings;
    pendingCreate = { nickname, ...rest };
    open();
  }

  function joinGame(pin: string, nickname: string, avatar?: string) {
    set(initial());
    hostToken = null;
    pendingJoin = { pin: pin.trim().toUpperCase(), nickname, avatar };
    open();
  }

  function resume(): boolean {
    const session = getStoredPcPlayerSession();
    if (!session) return false;
    hostToken = getStoredPcHostToken(session.pin);
    pendingCreate = null; pendingJoin = null;
    set({ ...initial(), pin: session.pin, nickname: session.nickname || null, playerToken: session.playerToken, isReconnecting: true, isHost: !!hostToken });
    open();
    return true;
  }

  function startGame() {
    const s = get(store);
    if (!ws || !s.pin || !hostToken) return;
    (ws as any).send('pc:start', { pin: s.pin, hostToken });
  }

  function rollDice() {
    const s = get(store);
    console.log('[Parcours] rollDice()', { pin: s.pin, playerId: s.playerId, status: s.status, currentPlayerId: s.currentPlayerId, turnPhase: s.turnPhase });
    if (!ws || !s.pin || !s.playerId || s.status !== 'IN_PROGRESS') return;
    if (s.currentPlayerId !== s.playerId) return;
    if (s.turnPhase !== 'TURN_START' && s.turnPhase !== 'POWER_SELECTION') return;
    console.log('[Parcours] -> send pc:roll_dice', { pin: s.pin });
    (ws as any).send('pc:roll_dice', { pin: s.pin });
  }

  function answerQuestion(answerIndex: number) {
    const s = get(store);
    if (!ws || !s.pin || !s.currentQuestion || s.currentQuestion.playerId !== s.playerId) return;
    console.log('[Parcours] -> send pc:answer', { pin: s.pin, answerIndex });
    (ws as any).send('pc:answer', { pin: s.pin, answerIndex });
  }

  function leave() {
    const s = get(store);
    if (ws && s.pin && s.playerId) (ws as any).send('pc:leave', { pin: s.pin });
    teardown();
    clearStoredPcPlayerSession();
    if (s.pin) clearPcHostToken(s.pin);
    hostToken = null; pendingCreate = null; pendingJoin = null;
    set(initial());
  }

  function disconnect() { teardown(); update((s) => ({ ...s, isConnected: false, isReconnecting: false })); }

  return {
    subscribe, createGame, joinGame, resume, startGame, rollDice, answerQuestion, leave, disconnect,
    isActiveFor: (pin: string) => !!ws && !ws.isDestroyed && get(store).pin === pin,
  };
}

export const parcoursStore = createParcoursStore();

export const pcPin = derived(parcoursStore, (s) => s.pin);
export const pcStatus = derived(parcoursStore, (s) => s.status);
export const pcPlayers = derived(parcoursStore, (s) => s.players);
export const pcBoard = derived(parcoursStore, (s) => s.board);
export const pcSettings = derived(parcoursStore, (s) => s.settings);
export const pcOrder = derived(parcoursStore, (s) => s.order);
export const pcIsHost = derived(parcoursStore, (s) => s.isHost);
export const pcIsConnected = derived(parcoursStore, (s) => s.isConnected);
export const pcError = derived(parcoursStore, (s) => s.error);
export const pcFatal = derived(parcoursStore, (s) => s.fatal);
export const pcTurnIndex = derived(parcoursStore, (s) => s.turnIndex);
export const pcCurrentPlayerId = derived(parcoursStore, (s) => s.currentPlayerId);
export const pcTurnPhase = derived(parcoursStore, (s) => s.turnPhase);
export const pcTimeRemaining = derived(parcoursStore, (s) => s.timeRemaining);
export const pcWinnerId = derived(parcoursStore, (s) => s.winnerId);
export const pcLastDice = derived(parcoursStore, (s) => s.lastDice);
export const pcCurrentQuestion = derived(parcoursStore, (s) => s.currentQuestion);
export const pcMeInPrison = derived(parcoursStore, (s) => !!s.playerId && !!s.players.find((p) => p.id === s.playerId)?.inPrison);
export const pcPlayerId = derived(parcoursStore, (s) => s.playerId);