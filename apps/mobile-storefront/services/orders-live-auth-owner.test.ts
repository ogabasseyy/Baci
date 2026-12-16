import { jest } from '@jest/globals';
import {
  AuthApiError,
  AuthRefreshDiscardedError,
  AuthRetryableFetchError,
  type Session,
} from '@supabase/supabase-js';
import {
  readActiveCheckoutSession,
  resolveCheckoutOrderAuth,
} from './orders-live-auth-owner';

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

function makeSession(
  accessToken: string,
  refreshToken: string,
  userId = accountA
): Session {
  return {
    access_token: accessToken,
    refresh_token: refreshToken,
    user: { id: userId },
  } as Session;
}

describe('readActiveCheckoutSession', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('returns null when getSession is unavailable or returns an error', async () => {
    await expect(readActiveCheckoutSession({})).resolves.toBeNull();
    await expect(
      readActiveCheckoutSession({
        getSession: jest.fn(async () => ({
          data: { session: null },
          error: new Error('failed'),
        })),
      })
    ).resolves.toBeNull();
  });

  it('bounds stalled getSession calls with a timeout', async () => {
    jest.useFakeTimers();
    const pending = readActiveCheckoutSession(
      {
        getSession: jest.fn(() => new Promise<never>(() => undefined)),
      },
      100
    );
    await jest.advanceTimersByTimeAsync(100);
    await expect(pending).resolves.toBeNull();
  });
});

describe('resolveCheckoutOrderAuth', () => {
  it('recovers active session via getSession when initial storage read was null for expectedOwner', async () => {
    const active = makeSession('active-access', 'active-refresh');
    const refreshed = makeSession('fresh-access', 'fresh-refresh');
    const auth = {
      getSession: jest.fn(async () => ({
        data: { session: active },
        error: null,
      })),
      refreshSession: jest.fn(async () => ({
        data: { session: refreshed },
        error: null,
      })),
    };

    const { outcome, storedSession, usedActiveSessionRecovery } =
      await resolveCheckoutOrderAuth({
        auth,
        expectedOwner: accountA,
        initialStoredSession: null,
        readCurrentStoredSession: async () => null,
      });

    expect(storedSession).toEqual(active);
    expect(usedActiveSessionRecovery).toBe(true);
    expect(outcome.result.session).toEqual(refreshed);
    expect(outcome.failureReason).toBeUndefined();
  });

  it('retries refresh once when AuthRefreshDiscardedError occurs but getSession confirms same-token session', async () => {
    const stored = makeSession('access-1', 'refresh-1');
    const refreshed = makeSession('access-2', 'refresh-2');
    const auth = {
      getSession: jest.fn(async () => ({
        data: { session: stored },
        error: null,
      })),
      refreshSession: jest
        .fn<
          () => Promise<{
            data: { session: Session | null };
            error: Error | null;
          }>
        >()
        .mockResolvedValueOnce({
          data: { session: null },
          error: new AuthRefreshDiscardedError(),
        })
        .mockResolvedValueOnce({
          data: { session: refreshed },
          error: null,
        }),
    };

    const { outcome } = await resolveCheckoutOrderAuth({
      auth,
      expectedOwner: accountA,
      initialStoredSession: stored,
      readCurrentStoredSession: async () => stored,
    });

    expect(auth.refreshSession).toHaveBeenCalledTimes(2);
    expect(outcome.result.session).toEqual(refreshed);
    expect(outcome.failureReason).toBeUndefined();
  });

  it('classifies rejected refresh tokens as refresh_rejected', async () => {
    const stored = makeSession('access-1', 'refresh-1');
    const auth = {
      refreshSession: jest.fn(async () => ({
        data: { session: null },
        error: new AuthApiError('Invalid Refresh Token', 400, 'invalid_grant'),
      })),
    };

    const { outcome } = await resolveCheckoutOrderAuth({
      auth,
      expectedOwner: accountA,
      initialStoredSession: stored,
      readCurrentStoredSession: async () => stored,
    });

    expect(outcome.result.session).toBeNull();
    expect(outcome.failureReason).toBe('refresh_rejected');
  });

  it('recovers a concurrently rotated active session when refresh_token was already rotated', async () => {
    const stale = makeSession('access-1', 'refresh-1');
    const rotated = makeSession('access-2', 'refresh-2');
    const auth = {
      getSession: jest.fn(async () => ({
        data: { session: rotated },
        error: null,
      })),
      refreshSession: jest.fn(async () => ({
        data: { session: null },
        error: new AuthApiError(
          'Invalid Refresh Token: Already Used',
          400,
          'invalid_grant'
        ),
      })),
    };

    const { outcome } = await resolveCheckoutOrderAuth({
      auth,
      expectedOwner: accountA,
      initialStoredSession: stale,
      readCurrentStoredSession: async () => stale,
    });

    expect(outcome.failureReason).toBeUndefined();
    expect(outcome.result.session).toEqual(rotated);
    expect(outcome.result.authorizationHeaders).toEqual({
      Authorization: 'Bearer access-2',
    });
  });

  it('classifies retryable fetch errors as refresh_transient', async () => {
    const stored = makeSession('access-1', 'refresh-1');
    const auth = {
      refreshSession: jest.fn(async () => ({
        data: { session: null },
        error: new AuthRetryableFetchError('network down', 0),
      })),
    };

    const { outcome } = await resolveCheckoutOrderAuth({
      auth,
      expectedOwner: accountA,
      initialStoredSession: stored,
      readCurrentStoredSession: async () => stored,
    });

    expect(outcome.result.session).toBeNull();
    expect(outcome.failureReason).toBe('refresh_transient');
  });

  it('classifies only network-like TypeErrors as refresh_transient and JS TypeErrors as refresh_rejected', async () => {
    const stored = makeSession('access-1', 'refresh-1');
    const networkReject = await resolveCheckoutOrderAuth({
      auth: {
        refreshSession: jest.fn(async () => {
          throw new TypeError('Network request failed');
        }),
      },
      expectedOwner: accountA,
      initialStoredSession: stored,
      readCurrentStoredSession: async () => stored,
    });
    const bugReject = await resolveCheckoutOrderAuth({
      auth: {
        refreshSession: jest.fn(async () => {
          throw new TypeError('Cannot read properties of undefined');
        }),
      },
      expectedOwner: accountA,
      initialStoredSession: stored,
      readCurrentStoredSession: async () => stored,
    });

    expect(networkReject.outcome.failureReason).toBe('refresh_transient');
    expect(bugReject.outcome.failureReason).toBe('refresh_rejected');
  });
});
