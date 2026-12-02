import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import {
  clearQuizPlayerPass,
  getCachedQuizPlayerPass,
  isPassExpiredLocally,
  rememberEventMerchant,
  resetEventMerchantCacheForTests,
  resolveCachedEventMerchant,
  saveQuizPlayerPass,
} from './quiz-player-pass-store';

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(async () => null),
  setItem: jest.fn(async () => undefined),
  removeItem: jest.fn(async () => undefined),
}));

function makePass(payload: Record<string, unknown>): string {
  return `bqp1.${Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')}.sig`;
}

describe('quiz-player-pass-store', () => {
  beforeEach(() => {
    clearQuizPlayerPass('u1');
    resetEventMerchantCacheForTests();
  });

  it('saves, retrieves, and clears merchant-scoped passes and event merchant mappings', async () => {
    const pass = makePass({ expiresAtMs: 9_000_000_000_000 });
    saveQuizPlayerPass('u1', pass, 'm1', 'evt-1');
    expect(await getCachedQuizPlayerPass('u1', 'm1')).toEqual({
      pass,
      merchantId: 'm1',
    });
    expect(await resolveCachedEventMerchant('evt-1')).toBe('m1');

    rememberEventMerchant('evt-2', 'm2');
    expect(await resolveCachedEventMerchant('evt-2')).toBe('m2');

    clearQuizPlayerPass('u1', 'm1');
    expect(await getCachedQuizPlayerPass('u1', 'm1')).toBeNull();
  });

  it('decodes UTF-8 payloads cleanly and fails closed on expired or malformed passes', () => {
    const validUtf8 = makePass({
      leaderboardUsername: 'Chidí 🌟',
      expiresAtMs: 2_000,
    });
    expect(isPassExpiredLocally(validUtf8, 1_999)).toBe(false);
    expect(isPassExpiredLocally(validUtf8, 2_000)).toBe(true);
    expect(isPassExpiredLocally('bqp1.not-json.sig', 1_000)).toBe(true);
    expect(isPassExpiredLocally('invalid', 1_000)).toBe(true);
  });
});
