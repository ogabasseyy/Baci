import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { supabase } from '../lib/supabase';
import type { AuthState } from './auth-store.types';
import { createAccountActions } from './auth-store-account';
import { createInitializeAction } from './auth-store-initialize';
import { syncAuthenticatedState } from './auth-store-sync';

jest.mock('../lib/supabase', () => ({
  supabase: {
    from: jest.fn(),
    auth: {
      getSession: jest.fn(),
      getUser: jest.fn(),
      refreshSession: jest.fn(),
      signOut: jest.fn(),
      onAuthStateChange: jest.fn(),
    },
  },
}));

jest.mock('../lib/logger', () => ({
  createLogger: () => ({
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  }),
}));

jest.mock('../lib/push-token-storage', () => ({
  getStoredPushToken: jest.fn(),
}));

jest.mock('../lib/query-cache-observer-safety', () => ({
  clearQueryCachePreservingObservers: jest.fn(),
}));

jest.mock('../lib/query-client', () => ({
  queryClient: {},
}));

jest.mock('./auth-store-push', () => ({
  clearLocalAndDeactivatePushToken: jest.fn(),
}));

jest.mock('./auth-store-sync', () => ({
  syncAuthenticatedState: jest.fn(),
}));

jest.mock('./cart-store', () => ({
  useCartStore: { getState: () => ({ items: [] }), setState: jest.fn() },
}));

jest.mock('./clear-device-cart', () => ({
  clearDeviceCartForAccountTeardown: jest.fn(),
}));

jest.mock('./comparison-store', () => ({
  useComparisonStore: { getState: () => ({ clearComparison: jest.fn() }) },
}));

jest.mock('./quiz-store', () => ({
  useQuizStore: { getState: () => ({ reset: jest.fn() }) },
}));

jest.mock('./saved-store', () => ({
  useSavedStore: { getState: () => ({ clearSaved: jest.fn() }) },
}));

function createMockStore() {
  let state = {
    user: null,
    session: null,
    customer: null,
    merchantId: null,
    isLoading: true,
    isInitialized: false,
    error: null,
    _authSubscription: null,
    _initializationInProgress: false,
    _initGen: 0,
  } as unknown as AuthState;

  const get = () => state;
  const set = (
    partial: Partial<AuthState> | ((prev: AuthState) => Partial<AuthState>)
  ) => {
    const patch = typeof partial === 'function' ? partial(state) : partial;
    state = { ...state, ...patch };
  };

  return { get, set };
}

function mockDeferredMerchantQuery() {
  let resolveMerchant!: (value: unknown) => void;
  const merchantPromise = new Promise((resolve) => {
    resolveMerchant = resolve;
  });
  (supabase.from as jest.Mock).mockReturnValue({
    select: jest.fn().mockReturnValue({
      eq: jest.fn().mockReturnValue({
        single: jest.fn().mockReturnValue(merchantPromise),
      }),
    }),
  });
  return { resolveMerchant };
}

describe('createInitializeAction startup concurrency', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('preserves merchantId and auth listener when signOut runs during startup lookup', async () => {
    const capturedListeners: Array<(event: string, session: unknown) => void> =
      [];
    (supabase.auth.onAuthStateChange as jest.Mock).mockImplementationOnce(
      (cb: unknown) => {
        capturedListeners.push(cb as (event: string, session: unknown) => void);
        return { data: { subscription: { unsubscribe: jest.fn() } } };
      }
    );

    const { resolveMerchant } = mockDeferredMerchantQuery();
    const staleSession = {
      user: { id: 'user-1', email: 'user@example.com' },
      access_token: 'stale-token',
    };
    (
      supabase.auth.getSession as jest.Mock<() => Promise<unknown>>
    ).mockResolvedValueOnce({ data: { session: staleSession }, error: null });
    (
      supabase.auth.getUser as jest.Mock<() => Promise<unknown>>
    ).mockResolvedValueOnce({
      data: { user: staleSession.user },
      error: null,
    });
    (
      supabase.auth.signOut as jest.Mock<() => Promise<unknown>>
    ).mockResolvedValue({ error: null });

    const { get, set } = createMockStore();
    const initialize = createInitializeAction({
      configuredMerchantId: '',
      get,
      merchantSlug: 'ogabassey',
      set,
    });
    const { signOut } = createAccountActions(set, get);

    const initPromise = initialize();
    await Promise.resolve();
    await signOut();

    resolveMerchant({
      data: { id: '33333333-3333-4333-8333-333333333333' },
      error: null,
    });
    await initPromise;

    expect(get().user).toBeNull();
    expect(get().session).toBeNull();
    expect(get().merchantId).toBe('33333333-3333-4333-8333-333333333333');
    expect(get()._authSubscription).not.toBeNull();

    const nextSession = {
      user: { id: 'user-2', email: 'next@example.com' },
      access_token: 'next-token',
    };
    capturedListeners[0]?.('SIGNED_IN', nextSession);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(syncAuthenticatedState).toHaveBeenCalledWith(
      expect.objectContaining({
        merchantId: '33333333-3333-4333-8333-333333333333',
        session: nextSession,
        user: nextSession.user,
      })
    );
  });

  it('does not overwrite a newer SIGNED_IN user when a pending startup resolves with null session', async () => {
    const capturedListeners: Array<(event: string, session: unknown) => void> =
      [];
    (supabase.auth.onAuthStateChange as jest.Mock).mockImplementationOnce(
      (cb: unknown) => {
        capturedListeners.push(cb as (event: string, session: unknown) => void);
        return { data: { subscription: { unsubscribe: jest.fn() } } };
      }
    );

    const { resolveMerchant } = mockDeferredMerchantQuery();
    (
      supabase.auth.getSession as jest.Mock<() => Promise<unknown>>
    ).mockResolvedValueOnce({ data: { session: null }, error: null });

    const { get, set } = createMockStore();
    (
      syncAuthenticatedState as jest.Mock<
        (args: {
          user: AuthState['user'];
          session: AuthState['session'];
        }) => Promise<void>
      >
    ).mockImplementationOnce(async ({ user, session }) => {
      // Mirror real syncAuthenticatedState: sets user/session without clearing startup flags.
      set({ user, session });
    });

    const initialize = createInitializeAction({
      configuredMerchantId: '',
      get,
      merchantSlug: 'ogabassey',
      set,
    });

    const initPromise = initialize();
    await Promise.resolve();

    const signedInSession = {
      user: { id: 'user-live', email: 'live@example.com' },
      access_token: 'live-token',
    };
    capturedListeners[0]?.('SIGNED_IN', signedInSession);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(get().isLoading).toBe(false);
    expect(get().isInitialized).toBe(true);
    expect(get()._initializationInProgress).toBe(false);

    resolveMerchant({
      data: { id: '55555555-5555-4555-8555-555555555555' },
      error: null,
    });
    await initPromise;

    expect(get().user?.id).toBe('user-live');
    expect(get().session).toEqual(signedInSession);
    expect(get().merchantId).toBe('55555555-5555-4555-8555-555555555555');
    expect(syncAuthenticatedState).toHaveBeenLastCalledWith(
      expect.objectContaining({
        merchantId: '55555555-5555-4555-8555-555555555555',
        session: signedInSession,
        skipImmediateState: true,
        user: signedInSession.user,
      })
    );
  });
});
