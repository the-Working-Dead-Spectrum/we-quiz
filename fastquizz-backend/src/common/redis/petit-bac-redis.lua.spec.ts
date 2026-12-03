import RedisMock = require('ioredis-mock');
import { ConfigService } from '@nestjs/config';
import { PetitBacRedisService } from './petit-bac-redis.service';

/**
 * Executes the real Lua scripts / MULTI transactions of PetitBacRedisService against ioredis-mock
 * (in-memory Redis with Lua support, no Docker needed).
 */
describe('PetitBacRedisService atomic operations (ioredis-mock)', () => {
  const PIN = 'ABC123';
  let client: InstanceType<typeof RedisMock>;
  let service: PetitBacRedisService;

  const createGame = (overrides: Partial<Parameters<PetitBacRedisService['createGame']>[1]> = {}) =>
    service.createGame(PIN, {
      roundCount: 26,
      roundDurationSec: 60,
      maxPlayers: 8,
      categories: ['firstName', 'country'],
      hostToken: 'host-token',
      ...overrides,
    });

  const startRound = (roundIndex = 0) =>
    service.compareAndSetState(PIN, { status: 'LOBBY' }, { status: 'ROUND_ACTIVE', roundIndex });

  // Peer validation is only accepted in VALIDATION (T-031): move the game there before correcting.
  const toValidation = async (roundIndex = 0) => {
    await startRound(roundIndex);
    return service.compareAndSetState(
      PIN,
      { status: 'ROUND_ACTIVE', roundIndex },
      { status: 'VALIDATION' },
    );
  };

  const join = (id: string, nickname: string) =>
    service.addPlayer(PIN, { id, nickname, joinedAt: Date.now() }, nickname.toLowerCase());

  beforeEach(async () => {
    client = new RedisMock();
    await client.flushall();
    service = new PetitBacRedisService({ get: () => undefined } as unknown as ConfigService);
    (service as unknown as { client: unknown }).client = client;
  });

  afterEach(async () => {
    await client.quit();
  });

  describe('keyspace isolation (ADR 0002 section 3)', () => {
    it('never writes a game: or room: key', async () => {
      await createGame();
      await join('p1', 'Alice');

      const keys = (await client.keys('*')) as string[];

      expect(keys.length).toBeGreaterThan(0);
      expect(keys.every((key) => key.startsWith('pb:'))).toBe(true);
    });
  });

  describe('addPlayer', () => {
    it('adds a player with a zeroed score and the connected flag', async () => {
      await createGame();

      expect(await join('p1', 'Alice')).toBe('OK');

      expect(await service.getAllPlayers(PIN)).toEqual([
        expect.objectContaining({ id: 'p1', nickname: 'Alice', score: 0, connected: true }),
      ]);
    });

    it('rejects the same nickname with another case (NICKNAME_TAKEN)', async () => {
      await createGame();
      await join('p1', 'Alice');

      expect(await join('p2', 'ALICE')).toBe('NICKNAME_TAKEN');
      expect(await service.getPlayerCount(PIN)).toBe(1);
    });

    it('rejects a player beyond maxPlayers (ROOM_FULL)', async () => {
      await createGame({ maxPlayers: 2 });
      await join('p1', 'Alice');

      expect(await join('p2', 'Bob')).toBe('OK');
      expect(await join('p3', 'Carol')).toBe('ROOM_FULL');
    });

    it('rejects a join once the game left the lobby, and an unknown game', async () => {
      await createGame();
      await startRound();

      expect(await join('p1', 'Alice')).toBe('GAME_ALREADY_STARTED');
      expect(
        await service.addPlayer('ZZZ999', { id: 'p9', nickname: 'Zed', joinedAt: 1 }, 'zed'),
      ).toBe('GAME_NOT_FOUND');
    });

    it('orders the players by arrival', async () => {
      await createGame();
      await join('p1', 'Alice');
      await join('p2', 'Bob');
      await join('p3', 'Carol');

      expect((await service.getAllPlayers(PIN)).map((p) => p.id)).toEqual(['p1', 'p2', 'p3']);
    });
  });

  describe('recordAnswers', () => {
    it('stores a copy once, and rejects a second submission (ALREADY_SUBMITTED)', async () => {
      await createGame();
      await startRound();

      expect(await service.recordAnswers(PIN, 0, 'p1', { country: 'France' })).toBe('OK');
      expect(await service.recordAnswers(PIN, 0, 'p1', { country: 'Spain' })).toBe('ALREADY_SUBMITTED');
      expect(await service.getAnswers(PIN, 0, 'p1')).toEqual({ country: 'France' });
    });

    it('rejects a submission outside ROUND_ACTIVE (INVALID_ROUND)', async () => {
      await createGame();

      expect(await service.recordAnswers(PIN, 0, 'p1', { country: 'France' })).toBe('INVALID_ROUND');
    });

    it('rejects a submission for another round index (INVALID_ROUND)', async () => {
      await createGame();
      await startRound();

      expect(await service.recordAnswers(PIN, 3, 'p1', { country: 'France' })).toBe('INVALID_ROUND');
    });

    it('rejects a submission on an unknown game (GAME_NOT_FOUND)', async () => {
      expect(await service.recordAnswers('ZZZ999', 0, 'p1', {})).toBe('GAME_NOT_FOUND');
    });

    it('returns every copy of a round through getRoundAnswers', async () => {
      await createGame();
      await startRound();
      await service.recordAnswers(PIN, 0, 'p1', { country: 'France' });
      await service.recordAnswers(PIN, 0, 'p2', { country: 'Spain' });

      expect(await service.getRoundAnswers(PIN, 0)).toEqual({
        p1: { country: 'France' },
        p2: { country: 'Spain' },
      });
    });
  });

  describe('recordCorrections', () => {
    it('stores one correction set per corrector (ALREADY_CORRECTED on the second)', async () => {
      await createGame();
      await toValidation();

      expect(await service.recordCorrections(PIN, 0, 'p2', { country: true })).toBe('OK');
      expect(await service.recordCorrections(PIN, 0, 'p2', { country: false })).toBe(
        'ALREADY_CORRECTED',
      );
      expect(await service.getCorrections(PIN, 0)).toEqual({ p2: { country: true } });
    });

    it('rejects a correction for another round index (INVALID_ROUND)', async () => {
      await createGame();
      await toValidation();

      expect(await service.recordCorrections(PIN, 5, 'p2', { country: true })).toBe('INVALID_ROUND');
    });

    it('rejects a correction outside VALIDATION (INVALID_STATE, T-031 single point of control)', async () => {
      await createGame();
      await startRound(); // ROUND_ACTIVE, not VALIDATION

      expect(await service.recordCorrections(PIN, 0, 'p2', { country: true })).toBe('INVALID_STATE');
      expect(await service.getCorrections(PIN, 0)).toEqual({});
    });

    it('rejects a correction on an unknown game (GAME_NOT_FOUND)', async () => {
      expect(await service.recordCorrections('ZZZ999', 0, 'p2', {})).toBe('GAME_NOT_FOUND');
    });
  });

  describe('compareAndSetState', () => {
    it('applies the update when the expectation matches', async () => {
      await createGame();

      expect(await service.compareAndSetState(PIN, { status: 'LOBBY' }, { status: 'ROUND_ACTIVE', roundIndex: 0 })).toBe(true);
      expect((await service.getState(PIN))?.status).toBe('ROUND_ACTIVE');
    });

    it('refuses when the status differs, and when the round index differs', async () => {
      await createGame();
      await startRound();

      expect(await service.compareAndSetState(PIN, { status: 'LOBBY' }, { status: 'FINISHED' })).toBe(false);
      expect(
        await service.compareAndSetState(PIN, { status: 'ROUND_ACTIVE', roundIndex: 1 }, { status: 'ROUND_CLOSED' }),
      ).toBe(false);
    });

    it('treats NOT_FINISHED as "any state but FINISHED"', async () => {
      await createGame();
      await service.compareAndSetState(PIN, { status: 'LOBBY' }, { status: 'FINISHED' });

      expect(await service.compareAndSetState(PIN, { status: 'NOT_FINISHED' }, { status: 'ABANDONED' })).toBe(false);
    });

    it('returns false on an unknown game', async () => {
      expect(await service.compareAndSetState('ZZZ999', { status: 'LOBBY' }, { status: 'FINISHED' })).toBe(false);
    });
  });

  describe('drawLetter', () => {
    it('draws 5 distinct letters and records them in usedLetters', async () => {
      await createGame();

      const drawn: string[] = [];
      for (let i = 0; i < 5; i++) {
        const { result, letter } = await service.drawLetter(PIN);
        expect(result).toBe('OK');
        drawn.push(letter as string);
      }

      expect(new Set(drawn).size).toBe(5);
      expect((await service.getState(PIN))?.usedLetters.sort()).toEqual([...drawn].sort());
    });

    it('exhausts the alphabet after 26 draws (LETTERS_EXHAUSTED)', async () => {
      await createGame();

      for (let i = 0; i < 26; i++) {
        expect((await service.drawLetter(PIN)).result).toBe('OK');
      }

      expect(await service.drawLetter(PIN)).toEqual({ result: 'LETTERS_EXHAUSTED', letter: null });
    });

    it('returns GAME_NOT_FOUND on an unknown game', async () => {
      expect(await service.drawLetter('ZZZ999')).toEqual({ result: 'GAME_NOT_FOUND', letter: null });
    });
  });

  describe('concurrent round close', () => {
    it('lets exactly one of two concurrent closes win (no double transition)', async () => {
      await createGame();
      await join('p1', 'Alice');
      await startRound();

      const results = await Promise.all([
        service.compareAndSetState(PIN, { status: 'ROUND_ACTIVE', roundIndex: 0 }, { status: 'ROUND_CLOSED' }),
        service.compareAndSetState(PIN, { status: 'ROUND_ACTIVE', roundIndex: 0 }, { status: 'ROUND_CLOSED' }),
      ]);

      expect(results.filter(Boolean)).toHaveLength(1);
      expect((await service.getState(PIN))?.status).toBe('ROUND_CLOSED');
    });

    it('refuses to close a round that is not the current one', async () => {
      await createGame();
      await startRound();

      expect(
        await service.compareAndSetState(PIN, { status: 'ROUND_ACTIVE', roundIndex: 7 }, { status: 'ROUND_CLOSED' }),
      ).toBe(false);
    });
  });

  describe('applyRoundScores', () => {
    it('adds points without closing the round', async () => {
      await createGame();
      await join('p1', 'Alice');
      await startRound();

      await service.applyRoundScores(PIN, [{ playerId: 'p1', points: 5 }]);

      expect((await service.getState(PIN))?.status).toBe('ROUND_ACTIVE');
      expect(await service.getLeaderboard(PIN)).toEqual([{ playerId: 'p1', score: 5, rank: 1 }]);
    });
  });

  describe('setConnected', () => {
    it('never recreates the flag of an unknown player', async () => {
      await createGame();

      await service.setConnected(PIN, 'ghost', false);

      expect(await client.hexists(`pb:${PIN}:connected`, 'ghost')).toBe(0);
    });

    it('toggles the flag of a known player', async () => {
      await createGame();
      await join('p1', 'Alice');

      await service.setConnected(PIN, 'p1', false);

      expect((await service.getAllPlayers(PIN))[0].connected).toBe(false);
    });
  });

  describe('tokens', () => {
    it('round-trips a player token and deletes both indexes', async () => {
      await createGame();
      await join('p1', 'Alice');

      await service.savePlayerToken('tok-1', PIN, 'p1');

      expect(await service.getPlayerTokenData('tok-1')).toEqual({ pin: PIN, playerId: 'p1' });
      expect(await service.getTokenByPlayer(PIN, 'p1')).toBe('tok-1');

      await service.deletePlayerToken('tok-1');

      expect(await service.getPlayerTokenData('tok-1')).toBeNull();
      expect(await service.getTokenByPlayer(PIN, 'p1')).toBeNull();
    });

    it('resolves a host token to its pin', async () => {
      await createGame();

      expect(await service.getHostPin('host-token')).toBe(PIN);
      expect(await service.getHostPin('nope')).toBeNull();
    });

    it('round-trips the host token with its player id (pb:host_reconnect, AC2)', async () => {
      await createGame({ hostPlayerId: 'p1' });

      expect(await service.getHostTokenData('host-token')).toEqual({ pin: PIN, playerId: 'p1' });
      expect(await service.getHostTokenData('nope')).toBeNull();
    });
  });

  describe('deleteGame', () => {
    it('removes every key of the game, including answers and player tokens', async () => {
      await createGame({ roundCount: 2 });
      await join('p1', 'Alice');
      await startRound();
      await service.savePlayerToken('tok-1', PIN, 'p1');
      await service.recordAnswers(PIN, 0, 'p1', { country: 'France' });
      await service.compareAndSetState(PIN, { status: 'ROUND_ACTIVE', roundIndex: 0 }, { status: 'VALIDATION' });
      await service.recordCorrections(PIN, 0, 'p1', { country: true });

      await service.deleteGame(PIN);

      expect(await client.keys(`pb:${PIN}:*`)).toEqual([]);
      expect(await client.get('pb:token:tok-1')).toBeNull();
      expect(await client.get('pb:token:host-token')).toBeNull();
    });
  });
});