import { jest } from '@jest/globals';
import type { Session } from '@supabase/supabase-js';

export const userAId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const userBId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

export const oxygenRequest = {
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

export function createOxygenOrderMocks() {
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

  return {
    mockFetchWithRetry,
    mockGetCheckoutStoredSession,
    mockGetSession,
    mockGetUser,
    mockReadCheckoutStoredSession,
    mockRefreshSession,
    mockTrackError,
  };
}

export function loadCreateOrderWithMocks(
  mocks: ReturnType<typeof createOxygenOrderMocks>
) {
  jest.doMock('@/stores/cart-store', () => ({
    useCartStore: {
      getState: () => ({ checkoutGeneration: 'cart-oxygen-1' }),
    },
  }));
  jest.doMock('@react-native-async-storage/async-storage', () => {
    const storage = new Map<string, string>();
    return {
      getItem: (key: string) => Promise.resolve(storage.get(key) ?? null),
      setItem: (key: string, value: string) => {
        storage.set(key, value);
        return Promise.resolve();
      },
    };
  });
  jest.doMock('@react-native-community/netinfo', () => ({
    fetch: jest.fn(() =>
      Promise.resolve({
        isConnected: true,
        isInternetReachable: true,
      })
    ),
  }));
  jest.doMock('expo-constants', () => ({
    default: {
      expoConfig: {
        extra: { apiUrl: 'https://test.api', merchantId: 'merchant-1' },
      },
    },
  }));
  jest.doMock('expo-crypto', () => ({
    randomUUID: () => require('node:crypto').randomUUID(),
    CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
    digestStringAsync: async (_algorithm: string, value: string) =>
      require('node:crypto').createHash('sha256').update(value).digest('hex'),
  }));
  jest.doMock('@/lib/logger', () => ({
    createLogger: () => ({
      debug: jest.fn(),
      error: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
    }),
  }));
  jest.doMock('@/lib/offline-queue', () => ({
    offlineQueue: { enqueue: jest.fn() },
  }));
  jest.doMock('@/services/analytics', () => ({
    trackCheckoutOrderCreated: jest.fn(),
    trackError: mocks.mockTrackError,
    trackEvent: jest.fn(),
  }));
  jest.doMock('@/lib/supabase', () => ({
    supabase: {
      auth: {
        getSession: mocks.mockGetSession,
        getUser: mocks.mockGetUser,
        refreshSession: mocks.mockRefreshSession,
      },
    },
    supabaseAuthStorage: {},
    supabaseAuthStorageKey: 'auth-key',
  }));
  jest.doMock('@/lib/api', () => ({
    ApiError: class extends Error {},
    DEFAULT_TIMEOUT: 30_000,
    NetworkError: class extends Error {},
    RetryExhaustedError: class extends Error {},
    TimeoutError: class extends Error {},
    fetchWithRetry: mocks.mockFetchWithRetry,
  }));
  jest.doMock('./orders-session', () => ({
    getCheckoutStoredSession: () => mocks.mockGetCheckoutStoredSession(),
  }));
  jest.doMock('./read-checkout-stored-session', () => ({
    readCheckoutStoredSession: () => mocks.mockReadCheckoutStoredSession(),
  }));

  return (require('./orders') as typeof import('./orders')).createOrder;
}
