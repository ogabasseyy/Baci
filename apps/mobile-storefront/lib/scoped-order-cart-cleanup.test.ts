import { useCartStore } from '@/stores/cart-store';
import { useNativeSharedCartStore } from '@/stores/native-shared-cart-store';
import {
  clearCartForCompletedOrder,
  preserveCartForResumedOrder,
  recordScopedOrderCartCleanup,
  resetScopedOrderCartCleanupForTests,
} from './scoped-order-cart-cleanup';

describe('scoped-order-cart-cleanup', () => {
  beforeEach(() => {
    resetScopedOrderCartCleanupForTests();
    useNativeSharedCartStore.setState({ enabled: false });
    useCartStore.setState({ items: [] });
  });

  it('calls clearCart for non-scoped full-cart orders', async () => {
    const clearCart = jest.fn();
    await clearCartForCompletedOrder({ orderId: 'order-full', clearCart });
    expect(clearCart).toHaveBeenCalledTimes(1);
  });

  it('removes only recorded scoped items for local gateway orders and is idempotent on repeat', async () => {
    recordScopedOrderCartCleanup('order-prepaid-1', ['line-tv']);
    const clearCart = jest.fn();
    const removeItem = jest.fn();

    await clearCartForCompletedOrder({
      orderId: 'order-prepaid-1',
      clearCart,
      removeItem,
    });

    expect(removeItem).toHaveBeenCalledTimes(1);
    expect(removeItem).toHaveBeenCalledWith('line-tv');
    expect(clearCart).not.toHaveBeenCalled();

    // Repeat call for the same orderId stays a no-op (never falls back to clearCart)
    await clearCartForCompletedOrder({
      orderId: 'order-prepaid-1',
      clearCart,
      removeItem,
    });
    expect(removeItem).toHaveBeenCalledTimes(1);
    expect(clearCart).not.toHaveBeenCalled();
  });

  it('refreshes the shared cart instead of clearing it when shared carts are enabled', async () => {
    const refresh = jest.fn().mockResolvedValue(undefined);
    useNativeSharedCartStore.setState({ enabled: true, refresh });
    recordScopedOrderCartCleanup('order-shared-1', ['line-prepaid']);

    const clearCart = jest.fn();
    const removeItem = jest.fn();

    await clearCartForCompletedOrder({
      orderId: 'order-shared-1',
      clearCart,
      removeItem,
    });

    expect(refresh).toHaveBeenCalledTimes(1);
    expect(clearCart).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();
  });

  it('refreshes shared cart instead of calling clearCart when storage has no record for the order', async () => {
    const refresh = jest.fn().mockResolvedValue(undefined);
    useNativeSharedCartStore.setState({ enabled: true, refresh });

    const clearCart = jest.fn();
    await clearCartForCompletedOrder({
      orderId: 'order-unrecorded-shared',
      clearCart,
    });

    expect(refresh).toHaveBeenCalledTimes(1);
    expect(clearCart).not.toHaveBeenCalled();
  });

  it('preserves unrelated items in the current cart when resuming a historical order', async () => {
    preserveCartForResumedOrder('order-from-web');

    const clearCart = jest.fn();
    await clearCartForCompletedOrder({
      orderId: 'order-from-web',
      clearCart,
    });

    expect(clearCart).not.toHaveBeenCalled();
  });

  it('keeps an existing local pending cleanup scope when resuming an order created from this cart', async () => {
    recordScopedOrderCartCleanup('order-from-mobile-cart', ['line-phone']);
    preserveCartForResumedOrder('order-from-mobile-cart');

    const clearCart = jest.fn();
    const removeItem = jest.fn();
    await clearCartForCompletedOrder({
      orderId: 'order-from-mobile-cart',
      clearCart,
      removeItem,
    });

    expect(removeItem).toHaveBeenCalledWith('line-phone');
    expect(clearCart).not.toHaveBeenCalled();
  });
});
