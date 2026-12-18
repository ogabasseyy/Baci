import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CheckoutOrderSubmissionContext } from './checkout-order-submission-types';
import { checkOpenOxygenOrderConflict } from './open-oxygen-order-guard';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  cancelStale: vi.fn(),
  toast: vi.fn(),
  stagingEnabled: vi.fn(() => false),
}));

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ rpc: mocks.rpc }),
}));
vi.mock('@/config/oxygen-storefront-staging', () => ({
  isOxygenStorefrontStagingEnabled: mocks.stagingEnabled,
}));
vi.mock('../cancel-stale-checkout-order', () => ({
  cancelStaleCheckoutOrder: mocks.cancelStale,
}));
vi.mock('@/hooks/use-toast', () => ({ toast: mocks.toast }));

function makeContext(
  resolver?: CheckoutOrderSubmissionContext['payment']['openOxygenConflictResolver'],
  overrides?: { resumedOrderId?: string; pendingOrderId?: string }
) {
  const pushSuccessRoute = vi.fn();
  const releaseSubmission = vi.fn();
  const context = {
    navigation: {
      pushSuccessRoute,
      getHref: (path: string) => `/ogabassey${path}`,
    },
    order: {
      pending: overrides?.pendingOrderId
        ? { orderId: overrides.pendingOrderId }
        : null,
    },
    resumed: {
      order: overrides?.resumedOrderId
        ? { id: overrides.resumedOrderId }
        : null,
    },
    payment: {
      openOxygenConflictResolver: resolver,
    },
    processing: { releaseSubmission },
  } as unknown as CheckoutOrderSubmissionContext;
  return { context, pushSuccessRoute, releaseSubmission };
}

const OPEN_ORDER = {
  orderId: '11111111-1111-4111-8111-111111111111',
  orderNumber: 'ORD-261207-00QR-5',
  total: 250000,
  currency: 'NGN',
  stage: null,
  canCancel: true,
};

describe('checkOpenOxygenOrderConflict', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.stagingEnabled.mockReturnValue(false);
  });

  it('continues when no open Oxygen order exists', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: null });
    const resolver = vi.fn();
    const { context } = makeContext(resolver);

    await expect(
      checkOpenOxygenOrderConflict(context, 'merchant-1')
    ).resolves.toBe(false);
    expect(resolver).not.toHaveBeenCalled();
  });

  it('skips prompt when the open order matches the resumed order', async () => {
    mocks.rpc.mockResolvedValue({ data: OPEN_ORDER, error: null });
    const resolver = vi.fn();
    const { context } = makeContext(resolver, {
      resumedOrderId: OPEN_ORDER.orderId,
    });

    await expect(
      checkOpenOxygenOrderConflict(context, 'merchant-1')
    ).resolves.toBe(false);
    expect(resolver).not.toHaveBeenCalled();
  });

  it('navigates to resume the existing Oxygen order when chosen', async () => {
    mocks.rpc.mockResolvedValue({ data: OPEN_ORDER, error: null });
    const resolver = vi.fn().mockResolvedValue('resume');
    const { context, pushSuccessRoute, releaseSubmission } =
      makeContext(resolver);

    await expect(
      checkOpenOxygenOrderConflict(context, 'merchant-1')
    ).resolves.toBe(true);
    expect(pushSuccessRoute).toHaveBeenCalledWith(
      `/ogabassey/checkout?oxygenOrderId=${OPEN_ORDER.orderId}`
    );
    expect(releaseSubmission).toHaveBeenCalledTimes(1);
  });

  it('rechecks after cancellation and lets the shopper resume a different order without cancelling it', async () => {
    const other = {
      ...OPEN_ORDER,
      orderNumber: 'ORD-OTHER',
      orderId: '22222222-2222-4222-8222-222222222222',
    };
    mocks.rpc
      .mockResolvedValueOnce({ data: OPEN_ORDER, error: null })
      .mockResolvedValueOnce({ data: other, error: null });
    mocks.cancelStale.mockResolvedValue('cancelled');
    const promptChoice = vi
      .fn()
      .mockResolvedValueOnce('cancel_and_continue')
      .mockResolvedValueOnce('resume');
    const { context, pushSuccessRoute } = makeContext(promptChoice);
    await expect(
      checkOpenOxygenOrderConflict(context, 'merchant-1')
    ).resolves.toBe(true);
    expect(promptChoice).toHaveBeenLastCalledWith({
      ...other,
      canCancel: false,
      previousOrderNumber: OPEN_ORDER.orderNumber,
    });
    expect(mocks.cancelStale).toHaveBeenCalledTimes(1);
    expect(pushSuccessRoute).toHaveBeenCalledWith(
      expect.stringContaining(other.orderId)
    );
  });
  it('blocks submission when the recheck has no result after cancellation', async () => {
    mocks.rpc
      .mockResolvedValueOnce({ data: OPEN_ORDER, error: null })
      .mockResolvedValueOnce({ error: null });
    mocks.cancelStale.mockResolvedValue('cancelled');
    const { context, releaseSubmission } = makeContext(
      vi.fn().mockResolvedValue('cancel_and_continue')
    );
    await expect(
      checkOpenOxygenOrderConflict(context, 'merchant-1')
    ).resolves.toBe(true);
    expect(releaseSubmission).toHaveBeenCalledTimes(1);
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({
        description: expect.stringContaining(OPEN_ORDER.orderNumber),
      })
    );
  });
  it('cancels the previous order and allows submission to continue when Cancel Previous is chosen', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: OPEN_ORDER, error: null });
    mocks.rpc.mockResolvedValueOnce({ data: null, error: null });
    mocks.cancelStale.mockResolvedValue('cancelled');
    const resolver = vi.fn().mockResolvedValue('cancel_and_continue');
    const { context, releaseSubmission } = makeContext(resolver);

    await expect(
      checkOpenOxygenOrderConflict(context, 'merchant-1')
    ).resolves.toBe(false);
    expect(mocks.cancelStale).toHaveBeenCalledWith({
      isAuthenticated: true,
      orderId: OPEN_ORDER.orderId,
      reason: 'Superseded by a new checkout order',
      merchantId: 'merchant-1',
    });
    expect(releaseSubmission).not.toHaveBeenCalled();
  });

  it('blocks new order creation if cancelling previous order fails', async () => {
    mocks.rpc.mockResolvedValue({ data: OPEN_ORDER, error: null });
    mocks.cancelStale.mockResolvedValue('live');
    const resolver = vi.fn().mockResolvedValue('cancel_and_continue');
    const { context, releaseSubmission } = makeContext(resolver);

    await expect(
      checkOpenOxygenOrderConflict(context, 'merchant-1')
    ).resolves.toBe(true);
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ variant: 'destructive' })
    );
    expect(releaseSubmission).toHaveBeenCalledTimes(1);
  });

  it('fails closed on RPC error, thrown exception, or malformed payload', async () => {
    mocks.rpc.mockResolvedValueOnce({
      data: null,
      error: { message: 'network timeout' },
    });
    const first = makeContext(vi.fn());
    await expect(
      checkOpenOxygenOrderConflict(first.context, 'merchant-1')
    ).resolves.toBe(true);
    expect(first.releaseSubmission).toHaveBeenCalledTimes(1);

    mocks.rpc.mockRejectedValueOnce(new Error('offline'));
    const second = makeContext(vi.fn());
    await expect(
      checkOpenOxygenOrderConflict(second.context, 'merchant-1')
    ).resolves.toBe(true);
    expect(second.releaseSubmission).toHaveBeenCalledTimes(1);

    mocks.rpc.mockResolvedValueOnce({
      data: { orderId: 'not-a-uuid' },
      error: null,
    });
    const third = makeContext(vi.fn());
    await expect(
      checkOpenOxygenOrderConflict(third.context, 'merchant-1')
    ).resolves.toBe(true);
    expect(third.releaseSubmission).toHaveBeenCalledTimes(1);
    expect(mocks.toast).toHaveBeenCalledTimes(3);
  });

  it('blocks concurrent duplicate conflict checks while one check is active', async () => {
    let resolveRpc!: (value: { data: null; error: null }) => void;
    mocks.rpc.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveRpc = resolve;
      })
    );
    const first = makeContext(vi.fn());
    const second = makeContext(vi.fn());

    const p1 = checkOpenOxygenOrderConflict(
      first.context,
      'merchant-concurrent'
    );
    const p2 = checkOpenOxygenOrderConflict(
      second.context,
      'merchant-concurrent'
    );

    await expect(p2).resolves.toBe(true);
    expect(second.releaseSubmission).toHaveBeenCalledTimes(1);
    resolveRpc({ data: null, error: null });
    await expect(p1).resolves.toBe(false);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  it('fails closed and releases lock when the open-order RPC stalls past deadline', async () => {
    vi.useFakeTimers();
    try {
      mocks.rpc.mockReturnValueOnce(
        new Promise(() => {
          // Never resolves
        })
      );
      const first = makeContext(vi.fn());
      const pending = checkOpenOxygenOrderConflict(
        first.context,
        'merchant-timeout'
      );
      await vi.advanceTimersByTimeAsync(15_001);
      await expect(pending).resolves.toBe(true);
      expect(first.releaseSubmission).toHaveBeenCalledTimes(1);
      expect(mocks.toast).toHaveBeenCalledWith(
        expect.objectContaining({ variant: 'destructive' })
      );

      // Lock must be released for a subsequent retry on the same merchant.
      mocks.rpc.mockResolvedValueOnce({ data: null, error: null });
      const second = makeContext(vi.fn());
      await expect(
        checkOpenOxygenOrderConflict(second.context, 'merchant-timeout')
      ).resolves.toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
