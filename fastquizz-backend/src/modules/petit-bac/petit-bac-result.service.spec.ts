import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaService } from '../../prisma/prisma.service';
import {
  PetitBacResultService,
  type FinishedGameSnapshot,
} from './petit-bac-result.service';

describe('PetitBacResultService', () => {
  let service: PetitBacResultService;
  let prisma: PrismaService & {
    $transaction: jest.Mock;
    petitBacGame: { update: jest.Mock; findUnique: jest.Mock };
    petitBacPlayer: { create: jest.Mock };
    petitBacRound: { create: jest.Mock };
  };

  let updateMock: jest.Mock;
  let findUniqueMock: jest.Mock;
  let playerCreateMock: jest.Mock;
  let roundCreateMock: jest.Mock;

  beforeEach(async () => {
    updateMock = jest.fn();
    findUniqueMock = jest.fn();
    playerCreateMock = jest.fn();
    roundCreateMock = jest.fn();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PetitBacResultService,
        {
          provide: PrismaService,
          useValue: {
            $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
              fn({
                petitBacGame: { update: updateMock },
                petitBacPlayer: { create: playerCreateMock },
                petitBacRound: { create: roundCreateMock },
              }),
            ),
            petitBacGame: { update: updateMock, findUnique: findUniqueMock },
            petitBacPlayer: { create: playerCreateMock },
            petitBacRound: { create: roundCreateMock },
          } as unknown as PrismaService,
        },
      ],
    }).compile();

    service = module.get(PetitBacResultService);
    prisma = module.get(PrismaService) as PrismaService & {
      $transaction: jest.Mock;
      petitBacGame: { update: jest.Mock; findUnique: jest.Mock };
      petitBacPlayer: { create: jest.Mock };
      petitBacRound: { create: jest.Mock };
    };
  });

  const baseSnapshot = (): FinishedGameSnapshot => ({
    pin: 'ABC123',
    finishedAt: new Date(2026, 11, 27, 10, 5),
    usedLetters: ['A', 'B'],
    players: [
      { playerId: 'p1', nickname: 'Alice', score: 50 },
      { playerId: 'p2', nickname: 'Bob', score: 50 },
      { playerId: 'p3', nickname: 'Carol', score: 30 },
    ],
    rounds: [
      {
        roundIndex: 0,
        letter: 'A',
        startedAt: new Date(2026, 11, 27, 10, 0),
        endedAt: new Date(2026, 11, 27, 10, 1),
        endReason: 'TIMEOUT',
        answers: [
          {
            playerId: 'p1',
            categoryId: 'country',
            text: 'France',
            isCorrect: true,
            points: 10,
            isDuplicate: false,
          },
          {
            playerId: 'p2',
            categoryId: 'country',
            text: 'France',
            isCorrect: true,
            points: 5,
            isDuplicate: true,
          },
        ],
      },
    ],
  });

  describe('persistFinishedGame', () => {
    it('writes the game, the players, the rounds and the answers in one transaction', async () => {
      updateMock.mockResolvedValue({ id: 'game-1', pin: 'ABC123' });

      await service.persistFinishedGame('ABC123', baseSnapshot());

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(updateMock).toHaveBeenCalledWith({
        where: { pin: 'ABC123', status: { not: 'FINISHED' } },
        data: {
          status: 'FINISHED',
          endedAt: expect.any(Date),
          usedLetters: ['A', 'B'],
        },
      });
      expect(playerCreateMock).toHaveBeenCalledTimes(3);
      expect(playerCreateMock).toHaveBeenCalledWith({
        data: { id: 'p1', gameId: 'game-1', nickname: 'Alice', score: 50 },
      });
      expect(roundCreateMock).toHaveBeenCalledTimes(1);
      expect(roundCreateMock).toHaveBeenCalledWith({
        data: {
          gameId: 'game-1',
          roundIndex: 0,
          letter: 'A',
          startedAt: baseSnapshot().rounds[0].startedAt,
          endedAt: baseSnapshot().rounds[0].endedAt,
          endReason: 'TIMEOUT',
          answers: {
            create: [
              {
                playerId: 'p1',
                categoryId: 'country',
                text: 'France',
                isCorrect: true,
                points: 10,
                isDuplicate: false,
              },
              {
                playerId: 'p2',
                categoryId: 'country',
                text: 'France',
                isCorrect: true,
                points: 5,
                isDuplicate: true,
              },
            ],
          },
        },
      });
    });

    it('is a no-op when the row is already FINISHED (compare-and-set lost, P2025)', async () => {
      const alreadyPersisted = Object.assign(
        new Error('Record to update not found.'),
        { code: 'P2025' },
      );
      updateMock.mockRejectedValue(alreadyPersisted);

      await expect(service.persistFinishedGame('ABC123', baseSnapshot())).resolves.toBeUndefined();
      expect(playerCreateMock).not.toHaveBeenCalled();
      expect(roundCreateMock).not.toHaveBeenCalled();
    });

    it('logs and swallows any other failure (players already have their results)', async () => {
      const otherError = Object.assign(new Error('connection lost'), { code: 'P2002' });
      updateMock.mockRejectedValue(otherError);
      const errorSpy = jest.spyOn((service as unknown as { logger: { error: jest.Mock } }).logger, 'error');

      await expect(service.persistFinishedGame('ABC123', baseSnapshot())).resolves.toBeUndefined();
      expect(errorSpy).toHaveBeenCalled();
      expect(playerCreateMock).not.toHaveBeenCalled();
    });
  });

  describe('getResults', () => {
    it('returns null for an unknown pin', async () => {
      findUniqueMock.mockResolvedValue(null);
      expect(await service.getResults('ZZZ999')).toBeNull();
    });

    it('returns null while the game is running (indistinguishable from an unknown pin)', async () => {
      findUniqueMock.mockResolvedValue({ pin: 'ABC123', status: 'ROUND_ACTIVE' });
      expect(await service.getResults('ABC123')).toBeNull();
    });

    it('returns the podium, the ex-aequo leaderboard and the per-round answers', async () => {
      const started = new Date(2026, 11, 27, 10, 0);
      const ended = new Date(2026, 11, 27, 10, 1);
      findUniqueMock.mockResolvedValue({
        pin: 'ABC123',
        status: 'FINISHED',
        endedAt: ended,
        roundCount: 2,
        categories: ['country', 'city'],
        players: [
          { id: 'p1', nickname: 'Alice', score: 50 },
          { id: 'p2', nickname: 'Bob', score: 50 },
          { id: 'p3', nickname: 'Carol', score: 30 },
        ],
        rounds: [
          {
            roundIndex: 0,
            letter: 'A',
            startedAt: started,
            endedAt: ended,
            endReason: 'TIMEOUT',
            answers: [
              {
                playerId: 'p1',
                categoryId: 'country',
                text: 'France',
                isCorrect: true,
                points: 10,
                isDuplicate: false,
              },
              {
                playerId: 'p2',
                categoryId: 'country',
                text: 'France',
                isCorrect: null,
                points: 10,
                isDuplicate: false,
              },
            ],
          },
        ],
      });

      const results = await service.getResults('ABC123');
      expect(results).toEqual({
        pin: 'ABC123',
        status: 'FINISHED',
        endedAt: ended,
        roundCount: 2,
        categories: ['country', 'city'],
        podium: [
          { playerId: 'p1', nickname: 'Alice', score: 50, rank: 1 },
          { playerId: 'p2', nickname: 'Bob', score: 50, rank: 1 },
          { playerId: 'p3', nickname: 'Carol', score: 30, rank: 3 },
        ],
        leaderboard: [
          { playerId: 'p1', nickname: 'Alice', score: 50, rank: 1 },
          { playerId: 'p2', nickname: 'Bob', score: 50, rank: 1 },
          { playerId: 'p3', nickname: 'Carol', score: 30, rank: 3 },
        ],
        rounds: [
          {
            roundIndex: 0,
            letter: 'A',
            startedAt: started,
            endedAt: ended,
            endReason: 'TIMEOUT',
            answers: [
              {
                playerId: 'p1',
                categoryId: 'country',
                text: 'France',
                isCorrect: true,
                points: 10,
                isDuplicate: false,
              },
              {
                playerId: 'p2',
                categoryId: 'country',
                text: 'France',
                isCorrect: null,
                points: 10,
                isDuplicate: false,
              },
            ],
          },
        ],
      });
    });
  });
});
