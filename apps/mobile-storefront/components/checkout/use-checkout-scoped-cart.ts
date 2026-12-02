import { useLocalSearchParams } from 'expo-router';
import { useCartCheckoutSnapshot } from '@/hooks/use-cart-checkout-snapshot';
import type { CheckoutPrizeSimulation } from './checkout-prize-simulation.types';
import { useCheckoutDisplayCart } from './use-checkout-display-cart';
import { useCheckoutPodScope } from './use-checkout-pod-scope';

/** Combines display-cart loading, POD group scoping, and shared-cart review binding. */
export function useCheckoutScopedCart({
  appliedDiscountAmount,
  currency,
  merchantId,
  merchantSlug,
  prizeSimulation,
}: {
  appliedDiscountAmount: number;
  currency?: string | null;
  merchantId?: string | null;
  merchantSlug?: string | null;
  prizeSimulation?: CheckoutPrizeSimulation;
}) {
  const { group: groupParam } = useLocalSearchParams<{ group?: string }>();
  const {
    clearCart: clearFullCart,
    items: allItems,
    removeItem,
    subtotal: allSubtotal,
  } = useCheckoutDisplayCart(prizeSimulation);

  const podScope = useCheckoutPodScope({
    allItems,
    allSubtotal,
    groupParam,
    clearCart: clearFullCart,
    removeItem,
    appliedDiscountAmount,
    currency,
    merchantId,
    merchantSlug,
    isPrizeSimulation: Boolean(prizeSimulation),
  });

  const cartReview = useCartCheckoutSnapshot(podScope.scopedItemIds);

  return {
    cartReview,
    clearCart: podScope.clearCartForCheckout,
    items: podScope.items,
    podScope,
    subtotal: podScope.subtotal,
  };
}
