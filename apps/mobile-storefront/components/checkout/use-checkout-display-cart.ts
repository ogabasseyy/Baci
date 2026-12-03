import { useShallow } from 'zustand/react/shallow';
import { reviewedCheckoutItems } from '@/lib/cart/reviewed-checkout-items';
import { getCartItemEffectivePrice } from '@/lib/cart-pricing';
import { useCartStore } from '@/stores/cart-store';
import { useNativeSharedCartStore } from '@/stores/native-shared-cart-store';
import type { CheckoutPrizeSimulation } from './checkout-prize-simulation.types';

export function useCheckoutDisplayCart(
  prizeSimulation?: CheckoutPrizeSimulation
) {
  const { cartItems, clearCart, removeItem } = useCartStore(
    useShallow((state) => ({
      cartItems: state.items,
      clearCart: state.clearCart,
      removeItem: state.removeItem,
    }))
  );

  const shared = useNativeSharedCartStore(
    useShallow((state) => ({
      enabled: state.enabled,
      checkoutReview: state.checkoutReview,
      snapshot: state.snapshot,
    }))
  );
  let reviewedItems = cartItems;
  if (
    shared.enabled &&
    shared.checkoutReview &&
    shared.snapshot &&
    shared.checkoutReview.merchantId === shared.snapshot.merchantId &&
    shared.checkoutReview.cartId === shared.snapshot.cartId &&
    shared.checkoutReview.cartVersion === shared.snapshot.version
  ) {
    try {
      reviewedItems = reviewedCheckoutItems(cartItems, shared.checkoutReview);
    } catch {
      /* Keep the visible cart; submission remains blocked until hydration. */
    }
  }
  const sanitize = (list: typeof cartItems) =>
    list.map((item) =>
      item.negotiationStatus === 'accepted' ||
      item.negotiatedPrice === undefined
        ? item
        : { ...item, negotiatedPrice: undefined }
    );
  const sanitizedFullItems = sanitize(cartItems);
  const sanitizedItems = sanitize(reviewedItems);
  const computeSubtotal = (list: typeof cartItems) =>
    list.reduce(
      (sum, item) =>
        sum + getCartItemEffectivePrice(item) * (item.quantity ?? 1),
      0
    );
  const reviewedSubtotal = computeSubtotal(sanitizedItems);
  const fullSubtotal = computeSubtotal(sanitizedFullItems);
  return {
    clearCart,
    removeItem,
    items: prizeSimulation ? [prizeSimulation.item] : sanitizedItems,
    fullItems: prizeSimulation ? [prizeSimulation.item] : sanitizedFullItems,
    subtotal: prizeSimulation ? 0 : reviewedSubtotal,
    fullSubtotal: prizeSimulation ? 0 : fullSubtotal,
  };
}
