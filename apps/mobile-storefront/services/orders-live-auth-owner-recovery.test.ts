import { jest } from '@jest/globals';
import type { Session } from '@supabase/supabase-js';
import {
  assertLiveCheckoutSendOwner,
  verifyLiveCheckoutSendOwner,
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
const accountB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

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

describe('assertLiveCheckoutSendOwner', () => {
  it('allows guest or undefined expectedOwner', () => {
    expect(() =>
      assertLiveCheckoutSendOwner(undefined, { resolvedUserIds: [] })
    ).not.toThrow();
    expect(() =>
      assertLiveCheckoutSendOwner('guest', { resolvedUserIds: [] })
    ).not.toThrow();
  });

  it('throws AUTH_ERROR when resolved user belongs to another account', () => {
    expect(() =>
      assertLiveCheckoutSendOwner(accountA, {
        resolvedUserIds: [accountB],
        storageUserId: accountA,
      })
    ).toThrow(expect.objectContaining({ code: 'AUTH_ERROR' }));
  });

  it('throws TIMEOUT_ERROR when storage read timed out with no resolved owner', () => {
    expect(() =>
      assertLiveCheckoutSendOwner(accountA, {
        resolvedUserIds: [],
        storageReadInconclusive: true,
      })
    ).toThrow(expect.objectContaining({ code: 'TIMEOUT_ERROR' }));
  });

  it('throws TIMEOUT_ERROR or NETWORK_ERROR when refresh failed transiently with storage still matching', () => {
    expect(() =>
      assertLiveCheckoutSendOwner(accountA, {
        authFailureReason: 'refresh_timeout',
        resolvedUserIds: [],
        storageUserId: accountA,
      })
    ).toThrow(expect.objectContaining({ code: 'TIMEOUT_ERROR' }));

    expect(() =>
      assertLiveCheckoutSendOwner(accountA, {
        authFailureReason: 'refresh_transient',
        resolvedUserIds: [],
        storageUserId: accountA,
      })
    ).toThrow(expect.objectContaining({ code: 'NETWORK_ERROR' }));
  });

  it('throws AUTH_ERROR when refresh was rejected or session is missing', () => {
    expect(() =>
      assertLiveCheckoutSendOwner(accountA, {
        authFailureReason: 'refresh_rejected',
        resolvedUserIds: [],
        storageUserId: accountA,
      })
    ).toThrow(expect.objectContaining({ code: 'AUTH_ERROR' }));

    expect(() =>
      assertLiveCheckoutSendOwner(accountA, {
        resolvedUserIds: [],
        storageUserId: undefined,
      })
    ).toThrow(expect.objectContaining({ code: 'AUTH_ERROR' }));
  });

  it('throws AUTH_ERROR when storage read conclusively sees sign-out after owner resolved, but allows inconclusive timeout', () => {
    expect(() =>
      assertLiveCheckoutSendOwner(accountA, {
        resolvedUserIds: [accountA],
        storageReadInconclusive: false,
        storageUserId: undefined,
      })
    ).toThrow(expect.objectContaining({ code: 'AUTH_ERROR' }));

    expect(() =>
      assertLiveCheckoutSendOwner(accountA, {
        resolvedUserIds: [accountA],
        storageReadInconclusive: true,
        storageUserId: undefined,
      })
    ).not.toThrow();
  });
});

describe('verifyLiveCheckoutSendOwner', () => {
  it('verifies via getSession when direct storage misses after active-session recovery', async () => {
    const active = makeSession('active-access', 'active-refresh', accountA);
    const auth = {
      getSession: jest.fn(async () => ({
        data: { session: active },
        error: null,
      })),
    };

    await expect(
      verifyLiveCheckoutSendOwner(accountA, {
        auth,
        resolvedUserIds: [accountA],
        sendSession: { session: null, timedOut: false },
        usedActiveSessionRecovery: true,
      })
    ).resolves.toBeUndefined();
    expect(auth.getSession).toHaveBeenCalledTimes(1);
  });

  it('rejects as AUTH_ERROR when both storage and getSession return null after recovery', async () => {
    const auth = {
      getSession: jest.fn(async () => ({
        data: { session: null },
        error: null,
      })),
    };

    await expect(
      verifyLiveCheckoutSendOwner(accountA, {
        auth,
        resolvedUserIds: [accountA],
        sendSession: { session: null, timedOut: false },
        usedActiveSessionRecovery: true,
      })
    ).rejects.toMatchObject({ code: 'AUTH_ERROR' });
  });

  it('rejects as AUTH_ERROR when storage misses and getSession returns a different user', async () => {
    const other = makeSession('other-access', 'other-refresh', accountB);
    const auth = {
      getSession: jest.fn(async () => ({
        data: { session: other },
        error: null,
      })),
    };

    await expect(
      verifyLiveCheckoutSendOwner(accountA, {
        auth,
        resolvedUserIds: [accountA],
        sendSession: { session: null, timedOut: false },
        usedActiveSessionRecovery: true,
      })
    ).rejects.toMatchObject({ code: 'AUTH_ERROR' });
  });

  it('rejects as AUTH_ERROR when storage was cleared after non-recovered session resolution', async () => {
    const active = makeSession('active-access', 'active-refresh', accountA);
    const auth = {
      getSession: jest.fn(async () => ({
        data: { session: active },
        error: null,
      })),
    };

    await expect(
      verifyLiveCheckoutSendOwner(accountA, {
        auth,
        resolvedUserIds: [accountA],
        sendSession: { session: null, timedOut: false },
        usedActiveSessionRecovery: false,
      })
    ).rejects.toMatchObject({ code: 'AUTH_ERROR' });
    expect(auth.getSession).not.toHaveBeenCalled();
  });
});
