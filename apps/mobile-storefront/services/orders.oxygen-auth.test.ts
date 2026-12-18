import { jest } from '@jest/globals';
import { AuthApiError, AuthRetryableFetchError } from '@supabase/supabase-js';
import {
  createOxygenOrderMocks,
  loadCreateOrderWithMocks,
  oxygenRequest,
  userAId,
  userBId,
} from './orders.oxygen-auth.test-utils';
import { sessionFixture } from './orders-auth-fallback.test-utils';

const mocks = createOxygenOrderMocks();
const createOrder = loadCreateOrderWithMocks(mocks);

describe('createOrder live authenticated Oxygen checkout errors', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mocks.mockGetUser.mockResolvedValue({
      data: { user: { id: userAId } },
      error: null,
    });
  });

  it('maps a rejected refresh token to AUTH_ERROR instead of Queued checkout session is not authorized', async () => {
    const stored = sessionFixture('valid-access', 'dead-refresh', userAId);
    mocks.mockReadCheckoutStoredSession.mockResolvedValue({
      session: stored,
      timedOut: false,
    });
    mocks.mockGetCheckoutStoredSession.mockResolvedValue(stored);
    mocks.mockGetSession.mockResolvedValue({
      data: { session: stored },
      error: null,
    });
    mocks.mockRefreshSession.mockResolvedValue({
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
    ).rejects.toMatchObject({ code: 'AUTH_ERROR' });

    expect(mocks.mockTrackError).not.toHaveBeenCalledWith(
      'order_creation_exception',
      'Queued checkout session is not authorized for this account',
      expect.anything()
    );
    expect(mocks.mockFetchWithRetry).not.toHaveBeenCalled();
  });

  it('maps a transient refresh transport failure to NETWORK_ERROR instead of UNKNOWN_ERROR', async () => {
    const stored = sessionFixture('valid-access', 'refresh-1', userAId);
    mocks.mockReadCheckoutStoredSession.mockResolvedValue({
      session: stored,
      timedOut: false,
    });
    mocks.mockGetCheckoutStoredSession.mockResolvedValue(stored);
    mocks.mockGetSession.mockResolvedValue({
      data: { session: stored },
      error: null,
    });
    mocks.mockRefreshSession.mockResolvedValue({
      data: { session: null },
      error: new AuthRetryableFetchError('Network request failed', 0),
    });

    await expect(
      createOrder(oxygenRequest, {
        checkoutGeneration: 'cart-oxygen-1',
        expectedOwner: userAId,
      })
    ).rejects.toMatchObject({ code: 'NETWORK_ERROR' });

    expect(mocks.mockTrackError).not.toHaveBeenCalledWith(
      'order_creation_exception',
      expect.anything(),
      expect.anything()
    );
    expect(mocks.mockFetchWithRetry).not.toHaveBeenCalled();
  });

  it('maps a non-network TypeError during refresh to AUTH_ERROR rather than NETWORK_ERROR', async () => {
    const stored = sessionFixture('valid-access', 'refresh-1', userAId);
    mocks.mockReadCheckoutStoredSession.mockResolvedValue({
      session: stored,
      timedOut: false,
    });
    mocks.mockGetCheckoutStoredSession.mockResolvedValue(stored);
    mocks.mockGetSession.mockResolvedValue({
      data: { session: stored },
      error: null,
    });
    mocks.mockRefreshSession.mockRejectedValue(
      new TypeError('Cannot read properties of undefined')
    );

    await expect(
      createOrder(oxygenRequest, {
        checkoutGeneration: 'cart-oxygen-1',
        expectedOwner: userAId,
      })
    ).rejects.toMatchObject({ code: 'AUTH_ERROR' });
    expect(mocks.mockFetchWithRetry).not.toHaveBeenCalled();
  });

  it('maps an account switch mid-checkout to AUTH_ERROR instead of DeferredOfflineMutationError', async () => {
    const sessionA = sessionFixture('access-a', 'refresh-a', userAId);
    const sessionB = sessionFixture('access-b', 'refresh-b', userBId);
    mocks.mockReadCheckoutStoredSession
      .mockResolvedValueOnce({ session: sessionA, timedOut: false })
      .mockResolvedValueOnce({ session: sessionB, timedOut: false });
    mocks.mockGetCheckoutStoredSession.mockResolvedValue(sessionA);
    mocks.mockGetSession.mockResolvedValue({
      data: { session: sessionA },
      error: null,
    });
    mocks.mockRefreshSession.mockResolvedValue({
      data: { session: sessionA },
      error: null,
    });

    await expect(
      createOrder(oxygenRequest, {
        checkoutGeneration: 'cart-oxygen-1',
        expectedOwner: userAId,
      })
    ).rejects.toMatchObject({ code: 'AUTH_ERROR' });
  });

  it('rejects as AUTH_ERROR when customer signs out between auth resolution and final storage read', async () => {
    const sessionA = sessionFixture('access-a', 'refresh-a', userAId);
    mocks.mockReadCheckoutStoredSession
      .mockResolvedValueOnce({ session: sessionA, timedOut: false })
      .mockResolvedValueOnce({ session: null, timedOut: false });
    mocks.mockGetCheckoutStoredSession.mockResolvedValue(sessionA);
    mocks.mockGetSession.mockResolvedValue({
      data: { session: sessionA },
      error: null,
    });
    mocks.mockRefreshSession.mockResolvedValue({
      data: { session: sessionA },
      error: null,
    });

    await expect(
      createOrder(oxygenRequest, {
        checkoutGeneration: 'cart-oxygen-1',
        expectedOwner: userAId,
      })
    ).rejects.toMatchObject({ code: 'AUTH_ERROR' });

    expect(mocks.mockFetchWithRetry).not.toHaveBeenCalled();
  });

  it('rejects as AUTH_ERROR when storage misses and getSession returns null after sign-out', async () => {
    const sessionA = sessionFixture('access-a', 'refresh-a', userAId);
    mocks.mockReadCheckoutStoredSession.mockResolvedValue({
      session: null,
      timedOut: false,
    });
    mocks.mockGetCheckoutStoredSession.mockResolvedValue(null);
    mocks.mockGetSession
      .mockResolvedValueOnce({ data: { session: sessionA }, error: null })
      .mockResolvedValueOnce({ data: { session: null }, error: null });
    mocks.mockRefreshSession.mockResolvedValue({
      data: { session: sessionA },
      error: null,
    });

    await expect(
      createOrder(oxygenRequest, {
        checkoutGeneration: 'cart-oxygen-1',
        expectedOwner: userAId,
      })
    ).rejects.toMatchObject({ code: 'AUTH_ERROR' });

    expect(mocks.mockFetchWithRetry).not.toHaveBeenCalled();
  });

  it('rejects as AUTH_ERROR when storage misses and getSession switches to another user before send', async () => {
    const sessionA = sessionFixture('access-a', 'refresh-a', userAId);
    const sessionB = sessionFixture('access-b', 'refresh-b', userBId);
    mocks.mockReadCheckoutStoredSession.mockResolvedValue({
      session: null,
      timedOut: false,
    });
    mocks.mockGetCheckoutStoredSession.mockResolvedValue(null);
    mocks.mockGetSession
      .mockResolvedValueOnce({ data: { session: sessionA }, error: null })
      .mockResolvedValueOnce({ data: { session: sessionB }, error: null });
    mocks.mockRefreshSession.mockResolvedValue({
      data: { session: sessionA },
      error: null,
    });

    await expect(
      createOrder(oxygenRequest, {
        checkoutGeneration: 'cart-oxygen-1',
        expectedOwner: userAId,
      })
    ).rejects.toMatchObject({ code: 'AUTH_ERROR' });

    expect(mocks.mockFetchWithRetry).not.toHaveBeenCalled();
  });

  it('preserves DeferredOfflineMutationError semantics when queuedReplay is true', async () => {
    const { DeferredOfflineMutationError } =
      require('@/lib/deferred-offline-mutation-error') as typeof import('@/lib/deferred-offline-mutation-error');
    const sessionA = sessionFixture('access-a', 'refresh-a', userAId);
    const sessionB = sessionFixture('access-b', 'refresh-b', userBId);
    mocks.mockReadCheckoutStoredSession
      .mockResolvedValueOnce({ session: sessionA, timedOut: false })
      .mockResolvedValueOnce({ session: sessionB, timedOut: false });
    mocks.mockGetCheckoutStoredSession.mockResolvedValue(sessionA);
    mocks.mockGetSession.mockResolvedValue({
      data: { session: sessionA },
      error: null,
    });
    mocks.mockRefreshSession.mockResolvedValue({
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
