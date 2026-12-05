import { useLocalSearchParams } from 'expo-router';
import { useCartCheckoutSnapshot } from '@/hooks/use-cart-checkout-snapshot';
import { getCartItemEffectivePrice } from '@/lib/cart-pricing';
import type { CheckoutPrizeSimulation } from './checkout-prize-simulation.types';
import { hasNegotiatedCheckoutItem } from './has-negotiated-checkout-item';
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
    fullItems,
    fullSubtotal,
    items: reviewedItems,
    removeItem,
  } = useCheckoutDisplayCart(prizeSimulation);

  // Derive POD grouping from fullItems (independent of shared checkoutReview)
  // so preparing a subset review never feeds a narrowed list back into podScope.
  const podScope = useCheckoutPodScope({
    allItems: fullItems,
    allSubtotal: fullSubtotal,
    groupParam,
    clearCart: clearFullCart,
    removeItem,
    appliedDiscountAmount: hasNegotiatedCheckoutItem(fullItems)
      ? 0
      : appliedDiscountAmount,
    currency,
    merchantId,
    merchantSlug,
    isPrizeSimulation: Boolean(prizeSimulation),
  });

  const cartReview = useCartCheckoutSnapshot(podScope.scopedItemIds);

  const reviewedById = new Map(reviewedItems.map((item) => [item.id, item]));
  const items = podScope.items.map((item) => reviewedById.get(item.id) ?? item);
  const subtotal = podScope.scopedGroupBlocked
    ? 0
    : prizeSimulation
      ? 0
      : items.reduce(
          (sum, item) =>
            sum + getCartItemEffectivePrice(item) * (item.quantity ?? 1),
          0
        );

  return {
    cartReview,
    clearCart: podScope.clearCartForCheckout,
    items,
    podScope,
    subtotal,
  };
}
