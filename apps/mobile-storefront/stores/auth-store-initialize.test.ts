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

describe('createInitializeAction startup performance', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (supabase.auth.onAuthStateChange as jest.Mock).mockReturnValue({
      data: { subscription: { unsubscribe: jest.fn() } },
    });
  });

  it('uses a valid configuredMerchantId immediately without querying the merchants table', async () => {
    (
      supabase.auth.getSession as jest.Mock<() => Promise<unknown>>
    ).mockResolvedValueOnce({
      data: { session: null },
      error: null,
    });

    const { get, set } = createMockStore();
    const initialize = createInitializeAction({
      configuredMerchantId: '11111111-1111-4111-8111-111111111111',
      get,
      merchantSlug: 'ogabassey',
      set,
    });

    await initialize();

    expect(supabase.from).not.toHaveBeenCalled();
    expect(get().merchantId).toBe('11111111-1111-4111-8111-111111111111');
    expect(get().isInitialized).toBe(true);
    expect(get().isLoading).toBe(false);
  });

  it('falls back to merchants slug lookup when configuredMerchantId is malformed', async () => {
    (supabase.from as jest.Mock).mockReturnValue({
      select: jest.fn().mockReturnValue({
        eq: jest.fn().mockReturnValue({
          single: jest.fn().mockReturnValue(
            Promise.resolve({
              data: { id: '44444444-4444-4444-8444-444444444444' },
              error: null,
            })
          ),
        }),
      }),
    });
    (
      supabase.auth.getSession as jest.Mock<() => Promise<unknown>>
    ).mockResolvedValueOnce({
      data: { session: null },
      error: null,
    });

    const { get, set } = createMockStore();
    const initialize = createInitializeAction({
      configuredMerchantId: 'not-a-valid-uuid',
      get,
      merchantSlug: 'ogabassey',
      set,
    });

    await initialize();

    expect(supabase.from).toHaveBeenCalledWith('merchants');
    expect(get().merchantId).toBe('44444444-4444-4444-8444-444444444444');
    expect(get().isInitialized).toBe(true);
  });

  it('runs merchant lookup and getSession concurrently when configuredMerchantId is absent', async () => {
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

    let getSessionCalledBeforeMerchantResolved = false;
    (supabase.auth.getSession as jest.Mock).mockImplementationOnce(() => {
      getSessionCalledBeforeMerchantResolved = true;
      return Promise.resolve({
        data: { session: null },
        error: null,
      });
    });

    const { get, set } = createMockStore();
    const initialize = createInitializeAction({
      configuredMerchantId: '',
      get,
      merchantSlug: 'ogabassey',
      set,
    });

    const initPromise = initialize();
    await Promise.resolve();

    expect(getSessionCalledBeforeMerchantResolved).toBe(true);

    resolveMerchant({
      data: { id: '11111111-1111-4111-8111-111111111111' },
      error: null,
    });
    await initPromise;

    expect(get().merchantId).toBe('11111111-1111-4111-8111-111111111111');
    expect(get().isInitialized).toBe(true);
  });

  it('preserves resolved merchantId when session validation rejects during startup', async () => {
    (supabase.from as jest.Mock).mockReturnValue({
      select: jest.fn().mockReturnValue({
        eq: jest.fn().mockReturnValue({
          single: jest.fn().mockReturnValue(
            Promise.resolve({
              data: { id: '22222222-2222-4222-8222-222222222222' },
              error: null,
            })
          ),
        }),
      }),
    });

    (
      supabase.auth.getSession as jest.Mock<() => Promise<unknown>>
    ).mockResolvedValueOnce({
      data: {
        session: {
          user: { id: 'user-1', email: 'user@example.com' },
          access_token: 'token',
        },
      },
      error: null,
    });
    (
      supabase.auth.getUser as jest.Mock<() => Promise<unknown>>
    ).mockRejectedValueOnce(
      new Error('Timeout: getUser took longer than 10000ms')
    );

    const { get, set } = createMockStore();
    const initialize = createInitializeAction({
      configuredMerchantId: '',
      get,
      merchantSlug: 'ogabassey',
      set,
    });

    await initialize();

    expect(get().merchantId).toBe('22222222-2222-4222-8222-222222222222');
    expect(get().isInitialized).toBe(true);
    expect(get().error).toContain('getUser');
  });

  it('does not publish a stale session when signOut completes during startup and keeps the auth listener active', async () => {
    const capturedListeners: Array<(event: string, session: unknown) => void> =
      [];
    (supabase.auth.onAuthStateChange as jest.Mock).mockImplementationOnce(
      (cb: unknown) => {
        capturedListeners.push(cb as (event: string, session: unknown) => void);
        return {
          data: { subscription: { unsubscribe: jest.fn() } },
        };
      }
    );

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

    const staleSession = {
      user: { id: 'user-1', email: 'user@example.com' },
      access_token: 'stale-token',
    };
    (
      supabase.auth.getSession as jest.Mock<() => Promise<unknown>>
    ).mockResolvedValueOnce({
      data: { session: staleSession },
      error: null,
    });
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
    expect(get().isInitialized).toBe(true);
    expect(get()._authSubscription).not.toBeNull();

    // A subsequent sign-in still flows through the preserved auth listener.
    const nextSession = {
      user: { id: 'user-2', email: 'next@example.com' },
      access_token: 'next-token',
    };
    expect(capturedListeners).toHaveLength(1);
    capturedListeners[0]?.('SIGNED_IN', nextSession);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(syncAuthenticatedState).toHaveBeenCalledWith(
      expect.objectContaining({
        session: nextSession,
        user: nextSession.user,
      })
    );
  });
});
