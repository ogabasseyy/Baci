import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  toast: vi.fn(),
}));

vi.mock('@/hooks/use-toast', () => ({
  toast: mocks.toast,
}));

import type { CheckoutOrderSubmissionContext } from './checkout-order-submission-types';
import {
  guardScopedCheckoutGroup,
  guardUnresolvedSharedCartSubset,
} from './guard-pod-checkout-subset';

function makeContext(overrides?: Partial<CheckoutOrderSubmissionContext['cart']>) {
  return {
    cart: {
      scopedGroupBlocked: false,
      hasUnresolvedSharedCartSubset: false,
      refreshSharedCart: vi.fn(async () => undefined),
      ...overrides,
    },
    processing: {
      releaseSubmission: vi.fn(),
      isOrderInFlightRef: { current: true },
    },
  } as unknown as CheckoutOrderSubmissionContext;
}

describe('guard-pod-checkout-subset', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('blocks submission and releases lock when scoped group eligibility is unresolved', () => {
    const context = makeContext({ scopedGroupBlocked: true });
    expect(guardScopedCheckoutGroup(context)).toBe(true);
    expect(context.processing.releaseSubmission).toHaveBeenCalledTimes(1);
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Checkout Group Pending' })
    );
  });

  it('refreshes shared cart and fails closed when a partial shared-cart subset lacks line IDs', async () => {
    const context = makeContext({ hasUnresolvedSharedCartSubset: true });
    await expect(guardUnresolvedSharedCartSubset(context)).resolves.toBe(true);
    expect(context.cart.refreshSharedCart).toHaveBeenCalledTimes(1);
    expect(context.processing.isOrderInFlightRef.current).toBe(false);
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Cart Syncing' })
    );
  });

  it('passes through when neither guard condition applies', async () => {
    const context = makeContext();
    expect(guardScopedCheckoutGroup(context)).toBe(false);
    await expect(guardUnresolvedSharedCartSubset(context)).resolves.toBe(false);
    expect(mocks.toast).not.toHaveBeenCalled();
  });
});
