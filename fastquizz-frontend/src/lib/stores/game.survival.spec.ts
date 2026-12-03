import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { get } from 'svelte/store';
import type { ServerEvent } from '$lib/types';

// The stores talk to a WebSocketManager. We replace it with an in-memory fake that records the
// registered handlers so a test can emit server events exactly like the browser would.
type Handler = (data: unknown) => void;

class FakeSocket {
  handlers = new Map<string, Set<Handler>>();
  sent: Array<{ event: string; data: unknown }> = [];
  closed = false;
  onOpenCallback?: () => void;

  on<E extends keyof ServerEvent>(event: E, handler: (data: ServerEvent[E]) => void): () => void {
    let set = this.handlers.get(event);
    if (!set) {
      set = new Set();
      this.handlers.set(event, set);
    }
    set.add(handler as Handler);
    return () => set?.delete(handler as Handler);
  }

  emit(event: string, data: unknown): void {
    this.handlers.get(event)?.forEach((handler) => handler(data));
  }

  send(event: string, data: unknown): boolean {
    this.sent.push({ event, data });
    return !this.closed;
  }

  connect(): void {
    // Mimic the browser: `open` fires asynchronously, after the store registered its handlers.
    setTimeout(() => this.onOpenCallback?.(), 0);
  }
  disconnect(): void {
    this.closed = true;
  }
}

let socket: FakeSocket;

vi.mock('$lib/utils/websocket', () => ({
  createWebSocketManager: (options: { onOpen?: () => void }) => {
    socket.onOpenCallback = options.onOpen;
    return socket;
  },
  destroyWebSocketManager: (instance?: FakeSocket) => (instance ?? socket)?.disconnect(),
  getGameSocketUrl: () => 'ws://localhost/game',
}));

import { hostGameStore, playerGameStore } from './game';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Resets the shared fake between tests (the stores keep a reference to it). */
function resetSocket(): void {
  socket.handlers.clear();
  socket.sent = [];
  socket.closed = false;
  socket.onOpenCallback = undefined;
}

const player = (id: string, nickname: string, lives: number) => ({
  id,
  nickname,
  score: 0,
  streak: 0,
  correctAnswersCount: 0,
  connected: true,
  joinedAt: 0,
  lives,
});

describe('host store — survival (T-027)', () => {
  beforeEach(() => {
    socket = new FakeSocket();
    localStorage.clear();
    hostGameStore.reset();
  });

  afterEach(() => {
    hostGameStore.reset();
  });

  it('stores the mode at creation', async () => {
    hostGameStore.createGame('quiz-1', undefined, 'survival');
    expect(get(hostGameStore).mode).toBe('survival');
    await flush();
  });

  it('defaults to classic mode', async () => {
    hostGameStore.createGame('quiz-1');
    await flush();
    expect(get(hostGameStore).mode).toBe('classic');
  });

  it('B-1: recovers the mode from game:state_changed (refresh / re-join snapshot)', async () => {
    hostGameStore.createGame('quiz-1'); // starts classic
    await flush();
    expect(get(hostGameStore).mode).toBe('classic');
    socket.emit('game:state_changed', {
      status: 'LOBBY',
      currentQuestionIndex: -1,
      questionCount: 3,
      timeRemaining: 0,
      players: [],
      mode: 'survival',
    });
    await flush();
    expect(get(hostGameStore).mode).toBe('survival');
  });

  it('captures manche:terminee and clears it on the next question:started', async () => {
    hostGameStore.createGame('quiz-1', undefined, 'survival');
    await flush();

    socket.emit('manche:terminee', {
      survivors: [{ playerId: 'p1', nickname: 'Alice', score: 900, rank: 1, correctAnswersCount: 0, lives: 2 }],
      eliminated: [{ playerId: 'p2', nickname: 'Bob', score: 100, rank: 2, correctAnswersCount: 0, lives: 0 }],
      survivorCount: 1,
    });
    await flush();
    expect(get(hostGameStore).manche?.survivorCount).toBe(1);
    expect(get(hostGameStore).manche?.eliminated[0].playerId).toBe('p2');

    socket.emit('question:started', {
      questionIndex: 1,
      questionCount: 3,
      questionText: 'Q2',
      imageUrl: null,
      timeLimit: 20,
      pointsMultiplier: 1,
      options: [],
      questionStartTime: 0,
      serverTime: 0,
    });
    await flush();
    expect(get(hostGameStore).manche).toBeNull();
  });
});

describe('player store — survival (T-027)', () => {
  beforeEach(() => {
    socket = new FakeSocket();
    localStorage.clear();
    playerGameStore.leave();
  });

  afterEach(() => {
    playerGameStore.leave();
  });

  it('captures manche:terminee and clears it on the next question:started', async () => {
    playerGameStore.join('123456', 'Alice');
    await flush();
    // player:joined snapshot carries the roster (with lives).
    socket.emit('player:joined', {
      playerId: 'p1',
      playerToken: 'tok',
      pin: '123456',
      nickname: 'Alice',
      quizTitle: 'Quiz',
      questionCount: 3,
      players: [player('p1', 'Alice', 2), player('p2', 'Bob', 0)],
      mode: 'survival',
    });
    await flush();
    expect(get(playerGameStore).mode).toBe('survival');
    expect(get(playerGameStore).players.find((p) => p.id === 'p1')?.lives).toBe(2);

    socket.emit('manche:terminee', {
      survivors: [{ playerId: 'p1', nickname: 'Alice', score: 900, rank: 1, correctAnswersCount: 0, lives: 1 }],
      eliminated: [{ playerId: 'p2', nickname: 'Bob', score: 100, rank: 2, correctAnswersCount: 0, lives: 0 }],
      survivorCount: 1,
    });
    await flush();
    expect(get(playerGameStore).manche?.survivorCount).toBe(1);

    socket.emit('question:started', {
      questionIndex: 1,
      questionCount: 3,
      questionText: 'Q2',
      imageUrl: null,
      timeLimit: 20,
      pointsMultiplier: 1,
      options: [],
      questionStartTime: 0,
      serverTime: 0,
    });
    await flush();
    expect(get(playerGameStore).manche).toBeNull();
  });

  it('applies each player own lives at the start of the next round (X: 4->3, Y stays 4)', async () => {
    playerGameStore.join('123456', 'Alice');
    await flush();
    socket.emit('player:joined', {
      playerId: 'p1',
      playerToken: 'tok',
      pin: '123456',
      nickname: 'Alice',
      quizTitle: 'Quiz',
      questionCount: 3,
      players: [player('p1', 'Alice', 4), player('p2', 'Bob', 4)],
      mode: 'survival',
    });
    await flush();

    // End of round: X lost a life (3), Y kept 4.
    socket.emit('manche:terminee', {
      survivors: [
        { playerId: 'p1', nickname: 'Alice', score: 500, rank: 1, correctAnswersCount: 0, lives: 3 },
        { playerId: 'p2', nickname: 'Bob', score: 400, rank: 2, correctAnswersCount: 0, lives: 4 },
      ],
      eliminated: [],
      survivorCount: 2,
    });
    await flush();
    // The badge does not change before the next round starts.
    expect(get(playerGameStore).players.find((p) => p.id === 'p1')?.lives).toBe(4);

    // Start of the next round: the roster now carries the decremented lives.
    socket.emit('question:started', {
      questionIndex: 1,
      questionCount: 3,
      questionText: 'Q2',
      imageUrl: null,
      timeLimit: 20,
      pointsMultiplier: 1,
      options: [],
      questionStartTime: 0,
      serverTime: 0,
    });
    await flush();
    expect(get(playerGameStore).players.find((p) => p.id === 'p1')?.lives).toBe(3);
    expect(get(playerGameStore).players.find((p) => p.id === 'p2')?.lives).toBe(4);
  });

  it('B-1: captures the mode from game:state_changed (classic -> no lives badge)', async () => {
    playerGameStore.join('123456', 'Alice');
    await flush();
    socket.emit('player:joined', {
      playerId: 'p1',
      playerToken: 'tok',
      pin: '123456',
      nickname: 'Alice',
      quizTitle: 'Quiz',
      questionCount: 3,
      players: [player('p1', 'Alice', 0)],
      mode: 'classic',
    });
    await flush();
    expect(get(playerGameStore).mode).toBe('classic');

    socket.emit('game:state_changed', {
      status: 'LOBBY',
      currentQuestionIndex: -1,
      questionCount: 3,
      timeRemaining: 0,
      players: [player('p1', 'Alice', 0)],
      mode: 'survival',
    });
    await flush();
    expect(get(playerGameStore).mode).toBe('survival');
  });
});