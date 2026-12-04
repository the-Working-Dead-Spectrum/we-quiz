// Petit Bac store (ADR 0002). Built on the existing WebSocket manager.

import { writable, derived, get } from 'svelte/store';
import { browser } from '$app/environment';
import {
  createWebSocketManager,
  destroyWebSocketManager,
  getGameSocketUrl,
  type WebSocketManager,
} from '$lib/utils/websocket';

const PB_TOKEN_PREFIX = 'pb_host_token_';
const PB_PLAYER_TOKEN_KEY = 'pb_player_token';
const PB_PLAYER_PIN_KEY = 'pb_player_pin';
const PB_PLAYER_NICKNAME_KEY = 'pb_player_nickname';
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

export function getStoredPbHostToken(pin: string): string | null { return storageGet(PB_TOKEN_PREFIX + pin); }
export function storePbHostToken(pin: string, token: string): void { storageSet(PB_TOKEN_PREFIX + pin, token); }
export function clearPbHostToken(pin: string): void { storageRemove(PB_TOKEN_PREFIX + pin); }

export interface PbStoredPlayerSession { playerToken: string; pin: string; nickname: string; }
export function getStoredPbPlayerSession(): PbStoredPlayerSession | null {
  const playerToken = storageGet(PB_PLAYER_TOKEN_KEY);
  const pin = storageGet(PB_PLAYER_PIN_KEY);
  if (!playerToken || !pin) return null;
  return { playerToken, pin, nickname: storageGet(PB_PLAYER_NICKNAME_KEY) ?? '' };
}
function storePlayerSession(s: PbStoredPlayerSession): void {
  storageSet(PB_PLAYER_TOKEN_KEY, s.playerToken);
  storageSet(PB_PLAYER_PIN_KEY, s.pin);
  storageSet(PB_PLAYER_NICKNAME_KEY, s.nickname);
}
export function clearStoredPbPlayerSession(): void {
  storageRemove(PB_PLAYER_TOKEN_KEY);
  storageRemove(PB_PLAYER_PIN_KEY);
  storageRemove(PB_PLAYER_NICKNAME_KEY);
}

export interface PbPublicPlayer { id: string; nickname: string; score: number; connected: boolean; }
export interface PbSettings { roundCount: number; roundDurationSec: number; maxPlayers: number; categories: string[]; }

export type PbStatus = 'LOBBY' | 'ROUND_ACTIVE' | 'ROUND_RESULT' | 'VALIDATION' | 'FINISHED';

export interface PbGameState {
  pin: string | null;
  status: PbStatus;
  settings: PbSettings | null;
  players: PbPublicPlayer[];
  playerId: string | null;
  playerToken: string | null;
  nickname: string | null;
  isHost: boolean;
  hostToken: string | null;
  isConnected: boolean;
  isReconnecting: boolean;
  error: string | null;
  fatal: { code: string; message: string } | null;
  // round
  roundIndex: number;
  roundCount: number;
  letter: string;
  categories: string[];
  deadline: number;
  timeRemaining: number;
  // own answers
  answers: Record<string, string>;
  submitted: boolean;
  // result
  roundResult: any | null;
  // validation
  validationCopy: any | null;
  // finished
  results: any | null;
}

function initial(): PbGameState {
  return {
    pin: null, status: 'LOBBY', settings: null, players: [],
    playerId: null, playerToken: null, nickname: null, isHost: false, hostToken: null,
    isConnected: false, isReconnecting: false, error: null, fatal: null,
    roundIndex: 0, roundCount: 0, letter: '', categories: [], deadline: 0, timeRemaining: 0,
    answers: {}, submitted: false, roundResult: null, validationCopy: null, results: null,
  };
}

export function createPetitBacStore() {
  const store = writable<PbGameState>(initial());
  const { subscribe, set, update } = store;
  let ws: WebSocketManager | null = null;
  let hostToken: string | null = null;
  let pendingCreate: any = null;
  let pendingJoin: any = null;

  const clock = { timer: null as any, start(ms: number) { this.stop(); const deadline = Date.now() + ms; const tick = () => { const r = Math.max(0, deadline - Date.now()); update(s => ({ ...s, timeRemaining: r })); if (r <= 0) this.stop(); }; tick(); this.timer = setInterval(tick, CLOCK_TICK_MS); }, stop() { if (this.timer) { clearInterval(this.timer); this.timer = null; } } };

  function teardown() { clock.stop(); if (ws) { destroyWebSocketManager(ws); ws = null; } }
  function fail(code: string, message: string) {
    if (get(store).pin) clearPbHostToken(get(store).pin!);
    hostToken = null; pendingCreate = null; pendingJoin = null;
    teardown();
    update(s => ({ ...s, isConnected: false, isReconnecting: false, error: null, fatal: { code, message } }));
  }

  function open() {
    teardown();
    const manager = createWebSocketManager({
      url: getGameSocketUrl().replace('/game', '/petit-bac'),
      identify: () => {
        const s = get(store);
        if (s.pin && hostToken) return { event: 'pb:host_reconnect', data: { hostToken } } as any;
        if (pendingCreate) return { event: 'pb:create', data: pendingCreate } as any;
        if (s.playerToken) return { event: 'pb:reconnect', data: { playerToken: s.playerToken } } as any;
        if (pendingJoin) return { event: 'pb:join', data: pendingJoin } as any;
        return null;
      },
      onOpen: () => update(s => ({ ...s, isConnected: true, isReconnecting: false })),
      onClose: (_e, willReconnect) => update(s => ({ ...s, isConnected: false, isReconnecting: willReconnect })),
    });
    ws = manager;

    const on = (ev: string, h: (d: any) => void) => (manager as any).on(ev, h);

    on('pb:created', (data: any) => {
      hostToken = data.hostToken;
      pendingCreate = null;
      if (data.pin) storePbHostToken(data.pin, data.hostToken);
      update(s => ({ ...s, pin: data.pin, status: data.status as PbStatus, settings: data.settings, isHost: true }));
    });
    on('pb:joined', (data: any) => {
      pendingJoin = null;
      storePlayerSession({ playerToken: data.playerToken, pin: data.pin, nickname: data.nickname });
      update(s => ({ ...s, pin: data.pin, playerId: data.playerId, playerToken: data.playerToken, nickname: data.nickname, players: data.players, isConnected: true }));
    });
    on('pb:state', (data: any) => {
      update(s => ({
        ...s, status: data.status as PbStatus, roundIndex: data.roundIndex, roundCount: data.roundCount,
        letter: data.letter, categories: data.categories, deadline: data.deadline, players: data.players,
        answers: data.answers ?? s.answers, submitted: data.submitted ?? s.submitted,
        roundResult: data.roundResult ?? s.roundResult,
        validationCopy: data.validationCopy ?? s.validationCopy,
        results: data.results ?? s.results,
      }));
      if (data.status === 'ROUND_ACTIVE') {
        const ms = Math.max(0, data.deadline - data.serverTime);
        clock.start(ms);
      } else { clock.stop(); }
    });
    on('pb:lobby', (data: any) => {
      update(s => ({ ...s, pin: data.pin, settings: data.settings, players: data.players }));
    });
    on('pb:round_started', (data: any) => {
      const ms = data.durationSec * 1000;
      update(s => ({
        ...s, status: 'ROUND_ACTIVE', roundIndex: data.roundIndex, roundCount: data.roundCount,
        letter: data.letter, categories: data.categories, deadline: data.roundStartTime + ms,
        answers: {}, submitted: false, roundResult: null,
      }));
      clock.start(ms);
    });
    on('pb:round_result', (data: any) => {
      clock.stop();
      update(s => ({ ...s, status: 'ROUND_RESULT', roundResult: data }));
    });
    on('pb:validation_assigned', (data: any) => {
      update(s => ({ ...s, status: 'VALIDATION', validationCopy: data }));
    });
    on('pb:game_finished', (data: any) => {
      clock.stop();
      const p = get(store).pin;
      if (p) clearPbHostToken(p);
      clearStoredPbPlayerSession();
      hostToken = null;
      update(s => ({ ...s, status: 'FINISHED', results: data }));
    });
    on('error', (e: any) => {
      const code = e?.code;
      if (code === 'GAME_NOT_FOUND' || code === 'HOST_UNAUTHORIZED' || code === 'INVALID_TOKEN') {
        const s = get(store);
        if (s.pin) clearPbHostToken(s.pin);
        hostToken = null; pendingCreate = null; pendingJoin = null; teardown();
        update(st => ({ ...st, isConnected: false, isReconnecting: false, fatal: { code, message: e?.message || 'Erreur' } }));
      } else {
        update(st => ({ ...st, error: e?.message || 'Erreur' }));
      }
    });

    manager.connect();
  }

  function createGame(nickname: string, roundCount: number, roundDurationSec: number, maxPlayers: number, categories: string[]) {
    set(initial());
    hostToken = null;
    pendingCreate = { nickname, roundCount, roundDurationSec, maxPlayers, categories };
    open();
  }

  function joinGame(pin: string, nickname: string) {
    set(initial());
    hostToken = null;
    pendingJoin = { pin: pin.trim().toUpperCase(), nickname };
    open();
  }

  function resume(): boolean {
    const session = getStoredPbPlayerSession();
    if (!session) return false;
    const token = getStoredPbHostToken(session.pin);
    hostToken = token;
    pendingCreate = null; pendingJoin = null;
    set({ ...initial(), pin: session.pin, nickname: session.nickname || null, playerToken: session.playerToken, isReconnecting: true, isHost: !!token });
    open();
    return true;
  }

  function startGame() {
    const s = get(store);
    if (!ws || !s.pin || !hostToken) return;
    (ws as any).send('pb:start', { pin: s.pin, hostToken });
  }

  function leave() {
    const s = get(store);
    if (ws && s.pin && s.playerId) (ws as any).send('pb:leave', { pin: s.pin });
    teardown();
    clearStoredPbPlayerSession();
    if (s.pin) clearPbHostToken(s.pin);
    hostToken = null; pendingCreate = null; pendingJoin = null;
    set(initial());
  }

  function submitAnswers(roundIndex: number, answers: Record<string, string>) {
    const s = get(store);
    if (!ws || !s.pin || !s.playerToken) return;
    (ws as any).send('pb:submit_answers', { pin: s.pin, roundIndex, answers });
    update(st => ({ ...st, submitted: true, answers }));
  }

  function submitCorrection(roundIndex: number, corrections: Array<{ categoryId: string; isCorrect: boolean }>) {
    const s = get(store);
    if (!ws || !s.pin) return;
    (ws as any).send('pb:correction', { pin: s.pin, roundIndex, corrections });
  }

  function nextRound() {
    const s = get(store);
    if (!ws || !s.pin || !hostToken) return;
    (ws as any).send('pb:next_round', { pin: s.pin, hostToken });
  }

  function disconnect() { teardown(); update(s => ({ ...s, isConnected: false, isReconnecting: false })); }

  return {
    subscribe, createGame, joinGame, resume, startGame, leave, disconnect,
    submitAnswers, submitCorrection, nextRound,
    isActiveFor: (pin: string) => !!ws && !ws.isDestroyed && get(store).pin === pin,
  };
}

export const petitBacStore = createPetitBacStore();

export const pbPin = derived(petitBacStore, s => s.pin);
export const pbStatus = derived(petitBacStore, s => s.status);
export const pbPlayers = derived(petitBacStore, s => s.players);
export const pbSettings = derived(petitBacStore, s => s.settings);
export const pbIsHost = derived(petitBacStore, s => s.isHost);
export const pbIsConnected = derived(petitBacStore, s => s.isConnected);
export const pbError = derived(petitBacStore, s => s.error);
export const pbFatal = derived(petitBacStore, s => s.fatal);
export const pbLetter = derived(petitBacStore, s => s.letter);
export const pbCategories = derived(petitBacStore, s => s.categories);
export const pbTimeRemaining = derived(petitBacStore, s => s.timeRemaining);
export const pbAnswers = derived(petitBacStore, s => s.answers);
export const pbSubmitted = derived(petitBacStore, s => s.submitted);
export const pbRoundResult = derived(petitBacStore, s => s.roundResult);
export const pbValidationCopy = derived(petitBacStore, s => s.validationCopy);
export const pbResults = derived(petitBacStore, s => s.results);
export const pbRoundIndex = derived(petitBacStore, s => s.roundIndex);
export const pbPlayerId = derived(petitBacStore, s => s.playerId);
