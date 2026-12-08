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

  it('cancels the previous order and allows submission to continue when Cancel Previous is chosen', async () => {
    mocks.rpc.mockResolvedValue({ data: OPEN_ORDER, error: null });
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
});
