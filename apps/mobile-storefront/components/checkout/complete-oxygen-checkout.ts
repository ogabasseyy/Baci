import { withTimeout } from '@baci/shared';
import { router } from 'expo-router';
import { logger } from '@/lib/logger';
import { markScopedOrderCartCleaned } from '@/lib/scoped-order-cart-cleanup';
import type { CartCheckoutBinding } from '@/schemas/cart-checkout-binding';
import { type CartItem, useCartStore } from '@/stores/cart-store';
import { useNativeSharedCartStore } from '@/stores/native-shared-cart-store';
import { clearAndPersistCheckoutCart } from './checkout-cart-persistence';

function cartLineValue(item: CartItem) {
  return JSON.stringify(item, (_key, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(
          Object.entries(value).sort(([left], [right]) =>
            left.localeCompare(right)
          )
        )
      : value
  );
}

function isSubmittedCartUnchanged(
  liveItems: readonly CartItem[],
  itemsSnapshot: readonly CartItem[],
  isPartialSubset: boolean
): boolean {
  if (!isPartialSubset) {
    return (
      liveItems.length === itemsSnapshot.length &&
      liveItems.every((item, index) => {
        const submitted = itemsSnapshot[index];
        return (
          submitted !== undefined &&
          cartLineValue(item) === cartLineValue(submitted)
        );
      })
    );
  }
  if (itemsSnapshot.length === 0) return false;
  const liveById = new Map(liveItems.map((item) => [item.id, item]));
  return itemsSnapshot.every((submitted) => {
    const liveItem = liveById.get(submitted.id);
    return (
      liveItem !== undefined &&
      cartLineValue(liveItem) === cartLineValue(submitted)
    );
  });
}

export async function completeOxygenCheckout({
  clearCart,
  generation,
  itemsSnapshot,
  orderId,
  scopedItemIds,
  sharedCartBinding,
}: {
  clearCart: () => void | Promise<void>;
  generation: string;
  itemsSnapshot: CartItem[];
  orderId: string;
  scopedItemIds?: readonly string[];
  sharedCartBinding?: CartCheckoutBinding;
}) {
  const live = useCartStore.getState();
  const shared = useNativeSharedCartStore.getState();
  const isPartialSubset = Boolean(scopedItemIds && scopedItemIds.length > 0);
  if (sharedCartBinding) {
    // The bound order already consumed its cart atomically on the server.
    // Never send a second clear that could target a new server cart.
    // Give the cart a chance to catch up without holding a saved order
    // behind an offline refresh. The cart can retry its own synchronization.
    if (shared.refresh) {
      try {
        await withTimeout(shared.refresh(), 1_000);
      } catch {
        logger.warn(
          'Checkout',
          'Shared cart refresh failed after saving the Oxygen order'
        );
      }
    }
    markScopedOrderCartCleaned(orderId);
  } else if (
    !shared.enabled &&
    live.checkoutGeneration === generation &&
    isSubmittedCartUnchanged(live.items, itemsSnapshot, isPartialSubset)
  ) {
    await clearAndPersistCheckoutCart(clearCart);
    markScopedOrderCartCleaned(orderId);
  }
  // The order is pending and can be resumed from order history. A settled
  // purchase and standard confirmation are handled by the financing flow.
  router.replace({ pathname: '/oxygen-checkout', params: { orderId } });
}
