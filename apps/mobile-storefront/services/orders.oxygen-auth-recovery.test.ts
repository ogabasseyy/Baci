import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import { AuthRefreshDiscardedError } from '@supabase/supabase-js';
import {
  createOxygenOrderMocks,
  loadCreateOrderWithMocks,
  oxygenRequest,
  userAId,
} from './orders.oxygen-auth.test-utils';
import { sessionFixture } from './orders-auth-fallback.test-utils';

const mocks = createOxygenOrderMocks();
const createOrder = loadCreateOrderWithMocks(mocks);

describe('createOrder live authenticated Oxygen checkout recovery', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mocks.mockGetUser.mockResolvedValue({
      data: { user: { id: userAId } },
      error: null,
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('recovers when initial storage read misses a pending write but getSession holds the active session', async () => {
    const active = sessionFixture('fresh-access', 'fresh-refresh', userAId);
    const refreshed = sessionFixture(
      'refreshed-access',
      'refreshed-refresh',
      userAId
    );
    mocks.mockReadCheckoutStoredSession
      .mockResolvedValueOnce({ session: null, timedOut: false })
      .mockResolvedValueOnce({ session: active, timedOut: false });
    mocks.mockGetCheckoutStoredSession.mockResolvedValue(active);
    mocks.mockGetSession.mockResolvedValue({
      data: { session: active },
      error: null,
    });
    mocks.mockRefreshSession.mockResolvedValue({
      data: { session: refreshed },
      error: null,
    });

    const result = await createOrder(oxygenRequest, {
      checkoutGeneration: 'cart-oxygen-1',
      expectedOwner: userAId,
    });

    expect(result.order.id).toBe('11111111-1111-4111-8111-111111111111');
    expect(mocks.mockFetchWithRetry.mock.calls[0]?.[1]?.headers).toMatchObject({
      Authorization: 'Bearer refreshed-access',
    });
  });

  it('recovers when both initial and final direct storage reads miss but getSession holds the active session', async () => {
    const active = sessionFixture('active-access', 'active-refresh', userAId);
    const refreshed = sessionFixture(
      'refreshed-access',
      'refreshed-refresh',
      userAId
    );
    mocks.mockReadCheckoutStoredSession.mockResolvedValue({
      session: null,
      timedOut: false,
    });
    mocks.mockGetCheckoutStoredSession.mockResolvedValue(null);
    mocks.mockGetSession.mockResolvedValue({
      data: { session: active },
      error: null,
    });
    mocks.mockRefreshSession.mockResolvedValue({
      data: { session: refreshed },
      error: null,
    });

    const result = await createOrder(oxygenRequest, {
      checkoutGeneration: 'cart-oxygen-1',
      expectedOwner: userAId,
    });

    expect(result.order.id).toBe('11111111-1111-4111-8111-111111111111');
    expect(mocks.mockFetchWithRetry.mock.calls[0]?.[1]?.headers).toMatchObject({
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
    mocks.mockReadCheckoutStoredSession.mockResolvedValue({
      session: stale,
      timedOut: false,
    });
    // Simulate storage read returning null during pending SecureStore write
    mocks.mockGetCheckoutStoredSession.mockResolvedValue(null);
    mocks.mockGetSession.mockResolvedValue({
      data: { session: rotated },
      error: null,
    });
    mocks.mockRefreshSession.mockResolvedValue({
      data: { session: null },
      error: new AuthRefreshDiscardedError(),
    });

    const result = await createOrder(oxygenRequest, {
      checkoutGeneration: 'cart-oxygen-1',
      expectedOwner: userAId,
    });

    expect(result.order.id).toBe('11111111-1111-4111-8111-111111111111');
    expect(mocks.mockFetchWithRetry.mock.calls[0]?.[1]?.headers).toMatchObject({
      Authorization: 'Bearer rotated-access',
    });
  });

  it('retries refresh once when AuthRefreshDiscardedError occurs with unrotated getSession and succeeds', async () => {
    const stored = sessionFixture('access-1', 'refresh-1', userAId);
    const refreshed = sessionFixture('access-2', 'refresh-2', userAId);
    mocks.mockReadCheckoutStoredSession.mockResolvedValue({
      session: stored,
      timedOut: false,
    });
    mocks.mockGetCheckoutStoredSession.mockResolvedValue(stored);
    mocks.mockGetSession.mockResolvedValue({
      data: { session: stored },
      error: null,
    });
    mocks.mockRefreshSession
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
    expect(mocks.mockFetchWithRetry.mock.calls[0]?.[1]?.headers).toMatchObject({
      Authorization: 'Bearer access-2',
    });
  });

  it('allows submission when final storage read times out after owner already resolved', async () => {
    const stored = sessionFixture('access-1', 'refresh-1', userAId);
    const refreshed = sessionFixture('access-2', 'refresh-2', userAId);
    mocks.mockReadCheckoutStoredSession
      .mockResolvedValueOnce({ session: stored, timedOut: false })
      .mockResolvedValueOnce({ session: null, timedOut: true });
    mocks.mockGetCheckoutStoredSession.mockResolvedValue(stored);
    mocks.mockGetSession.mockResolvedValue({
      data: { session: stored },
      error: null,
    });
    mocks.mockRefreshSession.mockResolvedValue({
      data: { session: refreshed },
      error: null,
    });

    const result = await createOrder(oxygenRequest, {
      checkoutGeneration: 'cart-oxygen-1',
      expectedOwner: userAId,
    });

    expect(result.order.id).toBe('11111111-1111-4111-8111-111111111111');
  });

  it('recovers when refreshSession times out after a concurrent auto-refresh rotated a valid same-user session', async () => {
    jest.useFakeTimers();
    const futureExpiry = Math.floor(Date.now() / 1000) + 3_600;
    const stale = {
      ...sessionFixture('stale-access', 'stale-refresh', userAId),
      expires_at: futureExpiry,
    };
    const rotated = {
      ...sessionFixture('rotated-access', 'rotated-refresh', userAId),
      expires_at: futureExpiry,
    };
    mocks.mockReadCheckoutStoredSession.mockResolvedValue({
      session: stale,
      timedOut: false,
    });
    mocks.mockGetCheckoutStoredSession.mockResolvedValue(stale);
    mocks.mockGetSession.mockResolvedValue({
      data: { session: rotated },
      error: null,
    });
    mocks.mockRefreshSession.mockImplementation(
      () => new Promise<never>(() => undefined)
    );

    const pending = createOrder(oxygenRequest, {
      checkoutGeneration: 'cart-oxygen-1',
      expectedOwner: userAId,
    });
    await jest.advanceTimersByTimeAsync(12_000);
    const result = await pending;

    expect(result.order.id).toBe('11111111-1111-4111-8111-111111111111');
    expect(mocks.mockFetchWithRetry.mock.calls[0]?.[1]?.headers).toMatchObject({
      Authorization: 'Bearer rotated-access',
    });
  });

  it('fails closed with Session refresh timed out when refresh_timeout has no valid rotated session', async () => {
    jest.useFakeTimers();
    const futureExpiry = Math.floor(Date.now() / 1000) + 3_600;
    const stale = {
      ...sessionFixture('stale-access', 'stale-refresh', userAId),
      expires_at: futureExpiry,
    };
    mocks.mockReadCheckoutStoredSession.mockResolvedValue({
      session: stale,
      timedOut: false,
    });
    mocks.mockGetCheckoutStoredSession.mockResolvedValue(stale);
    mocks.mockGetSession.mockResolvedValue({
      data: { session: null },
      error: null,
    });
    mocks.mockRefreshSession.mockImplementation(
      () => new Promise<never>(() => undefined)
    );

    const pending = createOrder(oxygenRequest, {
      checkoutGeneration: 'cart-oxygen-1',
      expectedOwner: userAId,
    });
    const rejection = expect(pending).rejects.toMatchObject({
      code: 'TIMEOUT_ERROR',
      message: 'Session refresh timed out. Please try again.',
    });
    await jest.advanceTimersByTimeAsync(12_000);
    await rejection;
    expect(mocks.mockFetchWithRetry).not.toHaveBeenCalled();
  });
});
