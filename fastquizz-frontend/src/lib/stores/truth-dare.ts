// Truth or Dare store (ADR 0003). Built on the existing WebSocket manager.

import { writable, derived, get } from 'svelte/store';
import { browser } from '$app/environment';
import {
  createWebSocketManager,
  destroyWebSocketManager,
  getGameSocketUrl,
  type WebSocketManager,
} from '$lib/utils/websocket';

const TD_TOKEN_PREFIX = 'td_host_token_';
const TD_PLAYER_TOKEN_KEY = 'td_player_token';
const TD_PLAYER_PIN_KEY = 'td_player_pin';
const TD_PLAYER_NICKNAME_KEY = 'td_player_nickname';
const CLOCK_TICK_MS = 250;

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

export function getStoredTdHostToken(pin: string): string | null { return storageGet(TD_TOKEN_PREFIX + pin); }
export function storeTdHostToken(pin: string, token: string): void { storageSet(TD_TOKEN_PREFIX + pin, token); }
export function clearTdHostToken(pin: string): void { storageRemove(TD_TOKEN_PREFIX + pin); }

export interface TdStoredPlayerSession { playerToken: string; pin: string; nickname: string; }
export function getStoredTdPlayerSession(): TdStoredPlayerSession | null {
  const playerToken = storageGet(TD_PLAYER_TOKEN_KEY);
  const pin = storageGet(TD_PLAYER_PIN_KEY);
  if (!playerToken || !pin) return null;
  return { playerToken, pin, nickname: storageGet(TD_PLAYER_NICKNAME_KEY) ?? '' };
}
function storePlayerSession(s: TdStoredPlayerSession): void {
  storageSet(TD_PLAYER_TOKEN_KEY, s.playerToken);
  storageSet(TD_PLAYER_PIN_KEY, s.pin);
  storageSet(TD_PLAYER_NICKNAME_KEY, s.nickname);
}
export function clearStoredTdPlayerSession(): void {
  storageRemove(TD_PLAYER_TOKEN_KEY);
  storageRemove(TD_PLAYER_PIN_KEY);
  storageRemove(TD_PLAYER_NICKNAME_KEY);
}

export interface TdPublicPlayer { id: string; nickname: string; connected: boolean; jokers: number; }
export interface TdSettings {
  minPlayers: number; maxPlayers: number; turnCount: number; turnDurationSec: number;
  maxIntensity: number; categories: string[]; jokersPerPlayer: number;
}

export type TdStatus = 'LOBBY' | 'PLAYING' | 'FINISHED';
export type TdTurnPhase = 'CHOOSING' | 'CHALLENGE';

export interface TdChallenge { turnIndex: number; playerId: string; type: 'ACTION' | 'VERITE'; content: string; category: string; intensity: number; }

export interface TdGameState {
  pin: string | null;
  status: TdStatus;
  settings: TdSettings | null;
  players: TdPublicPlayer[];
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
  turnCount: number;
  activePlayerId: string | null;
  turnPhase: TdTurnPhase;
  deadline: number;
  timeRemaining: number;
  challenge: TdChallenge | null;
  lastCompleted: { turnIndex: number; playerId: string; outcome: 'COMPLETED' | 'PASSED' } | null;
  results: any | null;
}

function initial(): TdGameState {
  return {
    pin: null, status: 'LOBBY', settings: null, players: [],
    playerId: null, playerToken: null, nickname: null, isHost: false, hostToken: null,
    isConnected: false, isReconnecting: false, error: null, fatal: null,
    turnIndex: -1, turnCount: 0, activePlayerId: null, turnPhase: 'CHOOSING', deadline: 0, timeRemaining: 0,
    challenge: null, lastCompleted: null, results: null,
  };
}

export function createTruthDareStore() {
  const store = writable<TdGameState>(initial());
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
      this.timer = setInterval(tick, CLOCK_TICK_MS);
    },
    stop() { if (this.timer) { clearInterval(this.timer); this.timer = null; } },
  };

  function teardown() { clock.stop(); if (ws) { destroyWebSocketManager(ws); ws = null; } }
  function fail(code: string, message: string) {
    if (get(store).pin) clearTdHostToken(get(store).pin!);
    hostToken = null; pendingCreate = null; pendingJoin = null;
    teardown();
    update((s) => ({ ...s, isConnected: false, isReconnecting: false, error: null, fatal: { code, message } }));
  }

  function open() {
    teardown();
    const manager = createWebSocketManager({
      url: getGameSocketUrl().replace('/game', '/truth-dare'),
      identify: () => {
        const s = get(store);
        if (s.pin && hostToken) return { event: 'td:host_reconnect', data: { hostToken } } as any;
        if (pendingCreate) return { event: 'td:create', data: pendingCreate } as any;
        if (s.playerToken) return { event: 'td:reconnect', data: { playerToken: s.playerToken } } as any;
        if (pendingJoin) return { event: 'td:join', data: pendingJoin } as any;
        return null;
      },
      onOpen: () => update((s) => ({ ...s, isConnected: true, isReconnecting: false })),
      onClose: (_e, willReconnect) => update((s) => ({ ...s, isConnected: false, isReconnecting: willReconnect })),
    });
    ws = manager;

    const on = (ev: string, h: (d: any) => void) => (manager as any).on(ev, h);

    on('td:created', (data: any) => {
      hostToken = data.hostToken;
      pendingCreate = null;
      if (data.pin) storeTdHostToken(data.pin, data.hostToken);
      update((s) => ({ ...s, pin: data.pin, status: data.status as TdStatus, settings: data.settings, isHost: true }));
    });
    on('td:joined', (data: any) => {
      pendingJoin = null;
      storePlayerSession({ playerToken: data.playerToken, pin: data.pin, nickname: data.nickname });
      update((s) => ({ ...s, pin: data.pin, playerId: data.playerId, playerToken: data.playerToken, nickname: data.nickname, players: data.players, isConnected: true }));
    });
    on('td:state', (data: any) => {
      update((s) => ({
        ...s, status: data.status as TdStatus, turnIndex: data.turnIndex, turnCount: data.turnCount,
        activePlayerId: data.activePlayerId, turnPhase: data.turnPhase as TdTurnPhase, deadline: data.deadline, players: data.players,
      }));
      if (data.status === 'PLAYING' && data.deadline) {
        clock.start(Math.max(0, data.deadline - data.serverTime));
      } else { clock.stop(); }
    });
    on('td:lobby', (data: any) => {
      update((s) => ({ ...s, pin: data.pin, settings: data.settings, players: data.players }));
    });
    on('td:turn_started', (data: any) => {
      const ms = data.durationSec * 1000;
      update((s) => ({
        ...s, status: 'PLAYING', turnIndex: data.turnIndex, turnCount: data.turnCount,
        activePlayerId: data.activePlayerId, turnPhase: 'CHOOSING', deadline: data.turnStartTime + ms,
        challenge: null, lastCompleted: null,
      }));
      clock.start(ms);
    });
    on('td:challenge', (data: any) => {
      update((s) => ({ ...s, turnPhase: 'CHALLENGE', challenge: data }));
      const dur = (get(store).settings?.turnDurationSec ?? 60) * 1000;
      clock.start(dur);
    });
    on('td:turn_completed', (data: any) => {
      update((s) => ({ ...s, lastCompleted: data }));
    });
    on('td:game_finished', (data: any) => {
      clock.stop();
      const p = get(store).pin;
      if (p) clearTdHostToken(p);
      clearStoredTdPlayerSession();
      hostToken = null;
      update((s) => ({ ...s, status: 'FINISHED', results: data, activePlayerId: null }));
    });
    on('error', (e: any) => {
      const code = e?.code;
      if (code === 'GAME_NOT_FOUND' || code === 'HOST_UNAUTHORIZED' || code === 'INVALID_TOKEN') {
        const s = get(store);
        if (s.pin) clearTdHostToken(s.pin);
        hostToken = null; pendingCreate = null; pendingJoin = null; teardown();
        update((st) => ({ ...st, isConnected: false, isReconnecting: false, fatal: { code, message: e?.message || 'Erreur' } }));
      } else {
        update((st) => ({ ...st, error: e?.message || 'Erreur' }));
      }
    });

    manager.connect();
  }

  function createGame(settings: TdSettings & { nickname: string }) {
    set(initial());
    hostToken = null;
    const { nickname, ...rest } = settings;
    pendingCreate = { nickname, ...rest };
    open();
  }

  function joinGame(pin: string, nickname: string) {
    set(initial());
    hostToken = null;
    pendingJoin = { pin: pin.trim().toUpperCase(), nickname };
    open();
  }

  function resume(): boolean {
    const session = getStoredTdPlayerSession();
    if (!session) return false;
    const token = getStoredTdHostToken(session.pin);
    hostToken = token;
    pendingCreate = null; pendingJoin = null;
    set({ ...initial(), pin: session.pin, nickname: session.nickname || null, playerToken: session.playerToken, isReconnecting: true, isHost: !!token });
    open();
    return true;
  }

  function startGame() {
    const s = get(store);
    if (!ws || !s.pin || !hostToken) return;
    (ws as any).send('td:start', { pin: s.pin, hostToken });
  }

  function choose(choice: 'ACTION' | 'VERITE') {
    const s = get(store);
    if (!ws || !s.pin) return;
    (ws as any).send('td:choose', { pin: s.pin, turnIndex: s.turnIndex, choice });
  }

  function complete() {
    const s = get(store);
    if (!ws || !s.pin) return;
    (ws as any).send('td:complete', { pin: s.pin, turnIndex: s.turnIndex });
  }

  function pass() {
    const s = get(store);
    if (!ws || !s.pin) return;
    (ws as any).send('td:pass', { pin: s.pin, turnIndex: s.turnIndex });
  }

  function stopGame() {
    const s = get(store);
    if (!ws || !s.pin || !hostToken) return;
    (ws as any).send('td:stop', { pin: s.pin, hostToken });
  }

  function leave() {
    const s = get(store);
    if (ws && s.pin && s.playerId) (ws as any).send('td:leave', { pin: s.pin });
    teardown();
    clearStoredTdPlayerSession();
    if (s.pin) clearTdHostToken(s.pin);
    hostToken = null; pendingCreate = null; pendingJoin = null;
    set(initial());
  }

  function disconnect() { teardown(); update((s) => ({ ...s, isConnected: false, isReconnecting: false })); }

  return {
    subscribe, createGame, joinGame, resume, startGame, choose, complete, pass, stopGame, leave, disconnect,
    isActiveFor: (pin: string) => !!ws && !ws.isDestroyed && get(store).pin === pin,
  };
}

export const truthDareStore = createTruthDareStore();

export const tdPin = derived(truthDareStore, (s) => s.pin);
export const tdStatus = derived(truthDareStore, (s) => s.status);
export const tdPlayers = derived(truthDareStore, (s) => s.players);
export const tdSettings = derived(truthDareStore, (s) => s.settings);
export const tdIsHost = derived(truthDareStore, (s) => s.isHost);
export const tdIsConnected = derived(truthDareStore, (s) => s.isConnected);
export const tdError = derived(truthDareStore, (s) => s.error);
export const tdFatal = derived(truthDareStore, (s) => s.fatal);
export const tdTurnIndex = derived(truthDareStore, (s) => s.turnIndex);
export const tdTurnCount = derived(truthDareStore, (s) => s.turnCount);
export const tdActivePlayerId = derived(truthDareStore, (s) => s.activePlayerId);
export const tdTurnPhase = derived(truthDareStore, (s) => s.turnPhase);
export const tdTimeRemaining = derived(truthDareStore, (s) => s.timeRemaining);
export const tdChallenge = derived(truthDareStore, (s) => s.challenge);
export const tdResults = derived(truthDareStore, (s) => s.results);
export const tdPlayerId = derived(truthDareStore, (s) => s.playerId);