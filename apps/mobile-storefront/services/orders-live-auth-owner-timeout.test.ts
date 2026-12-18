import { afterEach, describe, expect, it, jest } from '@jest/globals';
import type { Session } from '@supabase/supabase-js';
import { sessionFixture } from './orders-auth-fallback.test-utils';
import { resolveCheckoutOrderAuth } from './orders-live-auth-owner';

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({
    debug: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
  }),
}));

jest.mock('@/services/analytics', () => ({
  trackError: jest.fn(),
}));

const accountA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const accountB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function makeSession(
  accessToken: string,
  refreshToken: string,
  expiresAtSeconds: number,
  userId = accountA
): Session {
  return {
    ...sessionFixture(accessToken, refreshToken, userId),
    expires_at: expiresAtSeconds,
  };
}

describe('resolveCheckoutOrderAuth refresh_timeout fallback', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('recovers a rotated non-expired same-user session when refresh_timeout occurs', async () => {
    jest.useFakeTimers();
    const futureExpiry = Math.floor(Date.now() / 1000) + 3_600;
    const stale = makeSession('access-1', 'refresh-1', futureExpiry);
    const rotated = makeSession('access-2', 'refresh-2', futureExpiry);
    const auth = {
      getSession: jest.fn(async () => ({
        data: { session: rotated },
        error: null,
      })),
      refreshSession: jest.fn(() => new Promise<never>(() => undefined)),
    };

    const pending = resolveCheckoutOrderAuth({
      auth,
      expectedOwner: accountA,
      initialStoredSession: stale,
      readCurrentStoredSession: async () => stale,
    });
    await jest.advanceTimersByTimeAsync(12_000);
    const { outcome, usedActiveSessionRecovery } = await pending;

    expect(usedActiveSessionRecovery).toBe(true);
    expect(outcome.failureReason).toBeUndefined();
    expect(outcome.result.session).toEqual(rotated);
    expect(outcome.result.authorizationHeaders).toEqual({
      Authorization: 'Bearer access-2',
    });
  });

  it.each([
    {
      label: 'no active session exists',
      buildSession: () => null,
    },
    {
      label: 'the rotated session is already expired',
      buildSession: () =>
        makeSession(
          'access-2',
          'refresh-2',
          Math.floor(Date.now() / 1000) - 60
        ),
    },
    {
      label: 'the active session belongs to another user',
      buildSession: () =>
        makeSession(
          'access-2',
          'refresh-2',
          Math.floor(Date.now() / 1000) + 3_600,
          accountB
        ),
    },
    {
      label: 'the active session was not rotated',
      buildSession: () =>
        makeSession(
          'access-1',
          'refresh-1',
          Math.floor(Date.now() / 1000) + 3_600
        ),
    },
  ])('fails closed with refresh_timeout when $label', async ({
    buildSession,
  }) => {
    jest.useFakeTimers();
    const futureExpiry = Math.floor(Date.now() / 1000) + 3_600;
    const stale = makeSession('access-1', 'refresh-1', futureExpiry);
    const auth = {
      getSession: jest.fn(async () => ({
        data: { session: buildSession() },
        error: null,
      })),
      refreshSession: jest.fn(() => new Promise<never>(() => undefined)),
    };

    const pending = resolveCheckoutOrderAuth({
      auth,
      expectedOwner: accountA,
      initialStoredSession: stale,
      readCurrentStoredSession: async () => stale,
    });
    await jest.advanceTimersByTimeAsync(12_000);
    const { outcome } = await pending;

    expect(auth.refreshSession).toHaveBeenCalledTimes(1);
    expect(outcome.failureReason).toBe('refresh_timeout');
    expect(outcome.result.session).toBeNull();
    expect(outcome.result.authorizationHeaders).toEqual({});
  });
});
