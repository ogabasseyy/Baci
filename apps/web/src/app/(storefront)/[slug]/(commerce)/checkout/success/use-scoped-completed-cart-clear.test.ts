// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { recordScopedCheckoutOrderCleanup } from '@/components/storefront/ogabassey/pages/checkout/pod-checkout-subset';
import { useScopedCompletedCartClear } from './use-scoped-completed-cart-clear';

describe('useScopedCompletedCartClear', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it('removes only scoped lines for the verified order even if a later full checkout was started', () => {
    recordScopedCheckoutOrderCleanup(
      ['order-abc', 'ref-abc'],
      ['line-prepaid'],
      true
    );
    // Simulate shopper returning to checkout and submitting a separate full order before order-abc finishes
    recordScopedCheckoutOrderCleanup(
      ['order-second', 'ref-second'],
      ['line-prepaid', 'line-pod'],
      false
    );

    const clearCart = vi.fn();
    const removeFromCart = vi.fn();

    // First mount (initial verification after payment redirect with reference only)
    const first = renderHook(() =>
      useScopedCompletedCartClear({
        orderKeys: [null, 'ref-abc'],
        clearCart,
        removeFromCart,
      })
    );
    first.result.current();

    expect(removeFromCart).toHaveBeenCalledTimes(1);
    expect(removeFromCart).toHaveBeenCalledWith('line-prepaid');
    expect(clearCart).not.toHaveBeenCalled();

    // Second mount (simulates reloading /checkout/success?reference=ref-abc)
    first.unmount();
    const reloaded = renderHook(() =>
      useScopedCompletedCartClear({
        orderKeys: [null, 'ref-abc'],
        clearCart,
        removeFromCart,
      })
    );
    reloaded.result.current();

    expect(removeFromCart).toHaveBeenCalledTimes(1);
    expect(clearCart).not.toHaveBeenCalled();
  });

  it('clears the full cart once for non-scoped local orders and stays a no-op on reload', () => {
    recordScopedCheckoutOrderCleanup(
      ['order-full-1'],
      ['line-a', 'line-b'],
      false
    );
    const clearCart = vi.fn();
    const removeFromCart = vi.fn();

    const first = renderHook(() =>
      useScopedCompletedCartClear({
        orderKey: 'order-full-1',
        clearCart,
        removeFromCart,
      })
    );
    first.result.current();
    expect(clearCart).toHaveBeenCalledTimes(1);

    first.unmount();
    const reloaded = renderHook(() =>
      useScopedCompletedCartClear({
        orderKey: 'order-full-1',
        clearCart,
        removeFromCart,
      })
    );
    reloaded.result.current();
    expect(clearCart).toHaveBeenCalledTimes(1);
  });

  it('refreshes the shared cart instead of full-clearing when storage has no record for the order', () => {
    const clearCart = vi.fn();
    const removeFromCart = vi.fn();
    const refreshSharedCart = vi.fn().mockResolvedValue(undefined);

    const hook = renderHook(() =>
      useScopedCompletedCartClear({
        orderKeys: ['order-new-tab', 'ref-new-tab'],
        clearCart,
        removeFromCart,
        sharedCartEnabled: true,
        refreshSharedCart,
      })
    );
    hook.result.current();

    expect(refreshSharedCart).toHaveBeenCalledTimes(1);
    expect(clearCart).not.toHaveBeenCalled();
    expect(removeFromCart).not.toHaveBeenCalled();
  });
});
