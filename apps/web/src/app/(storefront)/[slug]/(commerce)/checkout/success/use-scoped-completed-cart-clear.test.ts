// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { saveScopedCheckoutLineIds } from '@/components/storefront/ogabassey/pages/checkout/pod-checkout-subset';
import { useScopedCompletedCartClear } from './use-scoped-completed-cart-clear';

describe('useScopedCompletedCartClear', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  it('removes only scoped lines once and stays a no-op across success-page reloads', () => {
    saveScopedCheckoutLineIds(['line-prepaid'], true);
    const clearCart = vi.fn();
    const removeFromCart = vi.fn();

    // First mount (initial verification after payment redirect)
    const first = renderHook(() =>
      useScopedCompletedCartClear({
        orderKey: 'order-abc',
        clearCart,
        removeFromCart,
      })
    );
    first.result.current();

    expect(removeFromCart).toHaveBeenCalledTimes(1);
    expect(removeFromCart).toHaveBeenCalledWith('line-prepaid');
    expect(clearCart).not.toHaveBeenCalled();

    // Second mount (simulates reloading /checkout/success?orderId=order-abc)
    first.unmount();
    const reloaded = renderHook(() =>
      useScopedCompletedCartClear({
        orderKey: 'order-abc',
        clearCart,
        removeFromCart,
      })
    );
    reloaded.result.current();

    expect(removeFromCart).toHaveBeenCalledTimes(1);
    expect(clearCart).not.toHaveBeenCalled();
  });

  it('clears the full cart once for non-scoped orders and stays a no-op on reload', () => {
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
});
