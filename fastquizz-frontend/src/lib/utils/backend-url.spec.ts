import { describe, it, expect, vi } from 'vitest';

vi.mock('$env/dynamic/public', () => ({ env: {} }));

import { parseBackendUrl, resolveApiBase, resolveGameSocketUrl } from './backend-url';

const location = (overrides: Partial<Location> = {}): Location =>
  ({
    hostname: 'localhost',
    port: '5173',
    protocol: 'http:',
    host: 'localhost:5173',
    ...overrides,
  }) as Location;

describe('backend-url resolvers', () => {
  describe('parseBackendUrl', () => {
    it('returns null when unset or blank', () => {
      expect(parseBackendUrl(undefined)).toBeNull();
      expect(parseBackendUrl('')).toBeNull();
      expect(parseBackendUrl('   ')).toBeNull();
    });

    it('keeps only the origin of the configured backend', () => {
      expect(parseBackendUrl('https://api.example.com')?.origin).toBe('https://api.example.com');
      expect(parseBackendUrl('https://api.example.com/')?.origin).toBe('https://api.example.com');
      expect(parseBackendUrl('https://api.example.com/api')?.origin).toBe('https://api.example.com');
      expect(parseBackendUrl('  http://localhost:3000  ')?.origin).toBe('http://localhost:3000');
    });

    it('throws a clear error naming the variable for invalid or non-http(s) values', () => {
      expect(() => parseBackendUrl('not a url')).toThrow(/PUBLIC_BACKEND_URL/);
      expect(() => parseBackendUrl('ftp://api.example.com')).toThrow(/PUBLIC_BACKEND_URL/);
    });
  });

  describe('resolveApiBase', () => {
    it('is same-origin /api when no backend is configured (local dev via Vite proxy)', () => {
      expect(resolveApiBase(null)).toBe('/api');
    });

    it('targets <backend>/api when a backend is configured (deployed frontend)', () => {
      expect(resolveApiBase(parseBackendUrl('https://api.example.com'))).toBe(
        'https://api.example.com/api',
      );
    });
  });

  describe('resolveGameSocketUrl', () => {
    it('targets wss://<backend>/game for an https backend, whatever the page origin', () => {
      const page = location({ hostname: 'we-quiz.vercel.app', host: 'we-quiz.vercel.app', protocol: 'https:', port: '' });
      expect(resolveGameSocketUrl(parseBackendUrl('https://api.example.com'), page)).toBe(
        'wss://api.example.com/game',
      );
    });

    it('targets ws://<backend>/game for an http backend', () => {
      expect(resolveGameSocketUrl(parseBackendUrl('http://localhost:3000'), location())).toBe(
        'ws://localhost:3000/game',
      );
    });

    it('targets ws://localhost:3000/game in local dev when nothing is configured', () => {
      expect(resolveGameSocketUrl(null, location())).toBe('ws://localhost:3000/game');
    });

    it('keeps the page origin when deployed without a configured backend', () => {
      const page = location({ hostname: 'example.com', host: 'example.com', protocol: 'https:', port: '' });
      expect(resolveGameSocketUrl(null, page)).toBe('wss://example.com/game');
    });
  });
});
