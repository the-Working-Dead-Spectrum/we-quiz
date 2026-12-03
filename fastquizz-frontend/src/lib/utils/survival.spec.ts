import { describe, it, expect } from 'vitest';
import {
  isEliminated,
  survivalSurvivors,
  survivalEliminated,
  isSurvivalPodiumReached,
  isPlayerAlive,
  livesLabel,
  mancheSurvivorIndex,
  mancheEntryFor,
  SURVIVAL_PODIUM_THRESHOLD,
} from './survival';
import type { LeaderboardEntry, MancheTermineeEvent, PlayerPublic } from '$lib/types';

const player = (id: string, lives: number): PlayerPublic => ({
  id,
  nickname: id.toUpperCase(),
  score: 0,
  streak: 0,
  correctAnswersCount: 0,
  connected: true,
  joinedAt: 0,
  lives,
});

const entry = (playerId: string, lives: number): LeaderboardEntry => ({
  playerId,
  nickname: playerId.toUpperCase(),
  score: 0,
  rank: 1,
  correctAnswersCount: 0,
  lives,
});

describe('survival helpers (T-027)', () => {
  describe('isEliminated', () => {
    it('is true at 0 or negative lives, false otherwise', () => {
      expect(isEliminated(player('a', 0))).toBe(true);
      expect(isEliminated(player('a', -1))).toBe(true);
      expect(isEliminated(player('a', 1))).toBe(false);
    });
  });

  describe('survivalSurvivors / survivalEliminated', () => {
    it('splits the roster by lives, keeping input order', () => {
      const players = [player('a', 2), player('b', 0), player('c', 3), player('d', 0)];
      expect(survivalSurvivors(players).map((p) => p.id)).toEqual(['a', 'c']);
      expect(survivalEliminated(players).map((p) => p.id)).toEqual(['b', 'd']);
    });
  });

  describe('isSurvivalPodiumReached', () => {
    it('is true at or below the threshold (3), false above', () => {
      expect(SURVIVAL_PODIUM_THRESHOLD).toBe(3);
      expect(isSurvivalPodiumReached(0)).toBe(true);
      expect(isSurvivalPodiumReached(1)).toBe(true);
      expect(isSurvivalPodiumReached(3)).toBe(true);
      expect(isSurvivalPodiumReached(4)).toBe(false);
    });
  });

  describe('isPlayerAlive', () => {
    it('is true with lives left, false when eliminated', () => {
      expect(isPlayerAlive(player('a', 1))).toBe(true);
      expect(isPlayerAlive(player('a', 0))).toBe(false);
    });

    it('treats undefined lives (classic) as alive and a missing player as not alive', () => {
      expect(isPlayerAlive({ lives: undefined } as unknown as PlayerPublic)).toBe(true);
      expect(isPlayerAlive(null)).toBe(false);
      expect(isPlayerAlive(undefined)).toBe(false);
    });
  });

  describe('livesLabel', () => {
    it('pluralizes', () => {
      expect(livesLabel(0)).toBe('0 vie');
      expect(livesLabel(1)).toBe('1 vie');
      expect(livesLabel(3)).toBe('3 vies');
    });
  });

  describe('manche helpers', () => {
    const manche: MancheTermineeEvent = {
      survivors: [entry('a', 2), entry('c', 1)],
      eliminated: [entry('b', 0)],
      survivorCount: 2,
    };

    it('mancheSurvivorIndex finds a survivor or returns -1', () => {
      expect(mancheSurvivorIndex(manche, 'a')).toBe(0);
      expect(mancheSurvivorIndex(manche, 'c')).toBe(1);
      expect(mancheSurvivorIndex(manche, 'b')).toBe(-1);
      expect(mancheSurvivorIndex(null, 'a')).toBe(-1);
      expect(mancheSurvivorIndex(manche, null)).toBe(-1);
    });

    it('mancheEntryFor finds an entry among survivors or eliminated', () => {
      expect(mancheEntryFor(manche, 'a')?.lives).toBe(2);
      expect(mancheEntryFor(manche, 'b')?.lives).toBe(0);
      expect(mancheEntryFor(manche, 'z')).toBeNull();
      expect(mancheEntryFor(null, 'a')).toBeNull();
    });
  });
});