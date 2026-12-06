import { jest } from '@jest/globals';
import {
  AuthApiError,
  AuthRefreshDiscardedError,
  AuthRetryableFetchError,
  type Session,
} from '@supabase/supabase-js';
import { sessionFixture } from './orders-auth-fallback.test-utils';

const userAId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const userBId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const mockGetUser =
  jest.fn<
    (jwt?: string) => Promise<{
      data: { user: { id: string } | null };
      error: Error | null;
    }>
  >();
const mockGetSession =
  jest.fn<
    () => Promise<{ data: { session: Session | null }; error: Error | null }>
  >();
const mockRefreshSession =
  jest.fn<
    () => Promise<{
      data: { session: Session | null };
      error: Error | null;
    }>
  >();
const mockReadCheckoutStoredSession =
  jest.fn<() => Promise<{ session: Session | null; timedOut: boolean }>>();
const mockGetCheckoutStoredSession = jest.fn<() => Promise<Session | null>>();
const mockTrackError = jest.fn();
const mockFetchWithRetry = jest.fn<
  (
    url: string,
    init: { body: string; headers: Record<string, string> },
    options: unknown
  ) => Promise<unknown>
>(async () => ({
  headers: { get: () => null },
  json: async () => ({
    amountDueToGateway: 102_000,
    order: {
      created_at: '2026-12-06T00:00:00Z',
      id: '11111111-1111-4111-8111-111111111111',
      order_number: 'ORD-001',
      payment_method: 'oxygen',
      currency: 'NGN',
      payment_status: 'unpaid',
      shipping_status: 'pending',
      total: 102_000,
      tracking_token: null,
    },
    wallet: null,
  }),
  ok: true,
  status: 200,
}));

const oxygenRequest = {
  customer_email: 'buyer@example.com',
  customer_name: 'Buyer',
  customer_phone: '+2348012345678',
  items: [{ id: 'product-1', name: 'Phone', price: 100_000, quantity: 1 }],
  payment_method: 'oxygen' as const,
  shipping_address: {
    address: '1 Test Street',
    city: 'Lagos',
    firstName: 'Test',
    lastName: 'Buyer',
    state: 'Lagos',
  },
  shipping_fee: 2_000,
  source: 'mobile_app' as const,
  subtotal: 100_000,
};

jest.mock('@/stores/cart-store', () => ({
  useCartStore: { getState: () => ({ checkoutGeneration: 'cart-oxygen-1' }) },
}));

jest.mock('@react-native-async-storage/async-storage', () => {
  const storage = new Map<string, string>();
  return {
    getItem: async (key: string) => storage.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      storage.set(key, value);
    },
  };
});

jest.mock('@react-native-community/netinfo', () => ({
  fetch: jest.fn(async () => ({
    isConnected: true,
    isInternetReachable: true,
  })),
}));

jest.mock('expo-constants', () => ({
  default: {
    expoConfig: {
      extra: { apiUrl: 'https://test.api', merchantId: 'merchant-1' },
    },
  },
}));

jest.mock('expo-crypto', () => ({
  randomUUID: () => require('node:crypto').randomUUID(),
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  digestStringAsync: async (_algorithm: string, value: string) =>
    require('node:crypto').createHash('sha256').update(value).digest('hex'),
}));

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({
    debug: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
  }),
}));

jest.mock('@/lib/offline-queue', () => ({
  offlineQueue: { enqueue: jest.fn() },
}));

jest.mock('@/services/analytics', () => ({
  trackCheckoutOrderCreated: jest.fn(),
  trackError: mockTrackError,
  trackEvent: jest.fn(),
}));

jest.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: mockGetSession,
      getUser: mockGetUser,
      refreshSession: mockRefreshSession,
    },
  },
  supabaseAuthStorage: {},
  supabaseAuthStorageKey: 'auth-key',
}));

jest.mock('@/lib/api', () => ({
  ApiError: class extends Error {},
  DEFAULT_TIMEOUT: 30_000,
  NetworkError: class extends Error {},
  RetryExhaustedError: class extends Error {},
  TimeoutError: class extends Error {},
  fetchWithRetry: mockFetchWithRetry,
}));

jest.mock('./orders-session', () => ({
  getCheckoutStoredSession: () => mockGetCheckoutStoredSession(),
}));

jest.mock('./read-checkout-stored-session', () => ({
  readCheckoutStoredSession: () => mockReadCheckoutStoredSession(),
}));

const { createOrder } =
  jest.requireActual<typeof import('./orders')>('./orders');

describe('createOrder live authenticated Oxygen checkout recovery & errors', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetUser.mockResolvedValue({
      data: { user: { id: userAId } },
      error: null,
    });
  });

  it('maps a rejected refresh token to AUTH_ERROR instead of Queued checkout session is not authorized', async () => {
    const stored = sessionFixture('valid-access', 'dead-refresh', userAId);
    mockReadCheckoutStoredSession.mockResolvedValue({
      session: stored,
      timedOut: false,
    });
    mockGetCheckoutStoredSession.mockResolvedValue(stored);
    mockGetSession.mockResolvedValue({
      data: { session: stored },
      error: null,
    });
    mockRefreshSession.mockResolvedValue({
      data: { session: null },
      error: new AuthApiError(
        'Invalid Refresh Token: Already Used',
        400,
        'invalid_grant'
      ),
    });

    await expect(
      createOrder(oxygenRequest, {
        checkoutGeneration: 'cart-oxygen-1',
        expectedOwner: userAId,
      })
    ).rejects.toMatchObject({
      code: 'AUTH_ERROR',
    });

    expect(mockTrackError).not.toHaveBeenCalledWith(
      'order_creation_exception',
      'Queued checkout session is not authorized for this account',
      expect.anything()
    );
    expect(mockFetchWithRetry).not.toHaveBeenCalled();
  });

  it('maps a transient refresh transport failure to NETWORK_ERROR instead of UNKNOWN_ERROR', async () => {
    const stored = sessionFixture('valid-access', 'refresh-1', userAId);
    mockReadCheckoutStoredSession.mockResolvedValue({
      session: stored,
      timedOut: false,
    });
    mockGetCheckoutStoredSession.mockResolvedValue(stored);
    mockGetSession.mockResolvedValue({
      data: { session: stored },
      error: null,
    });
    mockRefreshSession.mockResolvedValue({
      data: { session: null },
      error: new AuthRetryableFetchError('Network request failed', 0),
    });

    await expect(
      createOrder(oxygenRequest, {
        checkoutGeneration: 'cart-oxygen-1',
        expectedOwner: userAId,
      })
    ).rejects.toMatchObject({
      code: 'NETWORK_ERROR',
    });

    expect(mockTrackError).not.toHaveBeenCalledWith(
      'order_creation_exception',
      expect.anything(),
      expect.anything()
    );
    expect(mockFetchWithRetry).not.toHaveBeenCalled();
  });

  it('recovers when initial storage read misses a pending write but getSession holds the active session', async () => {
    const active = sessionFixture('fresh-access', 'fresh-refresh', userAId);
    const refreshed = sessionFixture(
      'refreshed-access',
      'refreshed-refresh',
      userAId
    );
    mockReadCheckoutStoredSession
      .mockResolvedValueOnce({ session: null, timedOut: false })
      .mockResolvedValueOnce({ session: active, timedOut: false });
    mockGetCheckoutStoredSession.mockResolvedValue(active);
    mockGetSession.mockResolvedValue({
      data: { session: active },
      error: null,
    });
    mockRefreshSession.mockResolvedValue({
      data: { session: refreshed },
      error: null,
    });

    const result = await createOrder(oxygenRequest, {
      checkoutGeneration: 'cart-oxygen-1',
      expectedOwner: userAId,
    });

    expect(result.order.id).toBe('11111111-1111-4111-8111-111111111111');
    expect(mockFetchWithRetry.mock.calls[0]?.[1]?.headers).toMatchObject({
      Authorization: 'Bearer refreshed-access',
    });
  });

  it('recovers from AuthRefreshDiscardedError when getSession holds the rotated session', async () => {
    const stale = sessionFixture('stale-access', 'stale-refresh', userAId);
    const rotated = sessionFixture(
      'rotated-access',
      'rotated-refresh',
      userAId
    );
    mockReadCheckoutStoredSession.mockResolvedValue({
      session: stale,
      timedOut: false,
    });
    // Simulate storage read returning null during pending SecureStore write
    mockGetCheckoutStoredSession.mockResolvedValue(null);
    mockGetSession.mockResolvedValue({
      data: { session: rotated },
      error: null,
    });
    mockRefreshSession.mockResolvedValue({
      data: { session: null },
      error: new AuthRefreshDiscardedError(),
    });

    const result = await createOrder(oxygenRequest, {
      checkoutGeneration: 'cart-oxygen-1',
      expectedOwner: userAId,
    });

    expect(result.order.id).toBe('11111111-1111-4111-8111-111111111111');
    expect(mockFetchWithRetry.mock.calls[0]?.[1]?.headers).toMatchObject({
      Authorization: 'Bearer rotated-access',
    });
  });

  it('maps an account switch mid-checkout to AUTH_ERROR instead of DeferredOfflineMutationError', async () => {
    const sessionA = sessionFixture('access-a', 'refresh-a', userAId);
    const sessionB = sessionFixture('access-b', 'refresh-b', userBId);
    mockReadCheckoutStoredSession
      .mockResolvedValueOnce({ session: sessionA, timedOut: false })
      .mockResolvedValueOnce({ session: sessionB, timedOut: false });
    mockGetCheckoutStoredSession.mockResolvedValue(sessionA);
    mockGetSession.mockResolvedValue({
      data: { session: sessionA },
      error: null,
    });
    mockRefreshSession.mockResolvedValue({
      data: { session: sessionA },
      error: null,
    });

    await expect(
      createOrder(oxygenRequest, {
        checkoutGeneration: 'cart-oxygen-1',
        expectedOwner: userAId,
      })
    ).rejects.toMatchObject({
      code: 'AUTH_ERROR',
    });
  });

  it('retries refresh once when AuthRefreshDiscardedError occurs with unrotated getSession and succeeds', async () => {
    const stored = sessionFixture('access-1', 'refresh-1', userAId);
    const refreshed = sessionFixture('access-2', 'refresh-2', userAId);
    mockReadCheckoutStoredSession.mockResolvedValue({
      session: stored,
      timedOut: false,
    });
    mockGetCheckoutStoredSession.mockResolvedValue(stored);
    mockGetSession.mockResolvedValue({
      data: { session: stored },
      error: null,
    });
    mockRefreshSession
      .mockResolvedValueOnce({
        data: { session: null },
        error: new AuthRefreshDiscardedError(),
      })
      .mockResolvedValueOnce({
        data: { session: refreshed },
        error: null,
      });

    const result = await createOrder(oxygenRequest, {
      checkoutGeneration: 'cart-oxygen-1',
      expectedOwner: userAId,
    });

    expect(result.order.id).toBe('11111111-1111-4111-8111-111111111111');
    expect(mockFetchWithRetry.mock.calls[0]?.[1]?.headers).toMatchObject({
      Authorization: 'Bearer access-2',
    });
  });

  it('preserves DeferredOfflineMutationError semantics when queuedReplay is true', async () => {
    const { DeferredOfflineMutationError } =
      require('@/lib/deferred-offline-mutation-error') as typeof import('@/lib/deferred-offline-mutation-error');
    const sessionA = sessionFixture('access-a', 'refresh-a', userAId);
    const sessionB = sessionFixture('access-b', 'refresh-b', userBId);
    mockReadCheckoutStoredSession
      .mockResolvedValueOnce({ session: sessionA, timedOut: false })
      .mockResolvedValueOnce({ session: sessionB, timedOut: false });
    mockGetCheckoutStoredSession.mockResolvedValue(sessionA);
    mockGetSession.mockResolvedValue({
      data: { session: sessionA },
      error: null,
    });
    mockRefreshSession.mockResolvedValue({
      data: { session: sessionA },
      error: null,
    });

    await expect(
      createOrder(oxygenRequest, {
        checkoutGeneration: 'cart-oxygen-1',
        expectedOwner: userAId,
        queuedReplay: true,
      })
    ).rejects.toBeInstanceOf(DeferredOfflineMutationError);
  });
});
