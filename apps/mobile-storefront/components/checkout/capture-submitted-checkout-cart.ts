import { deferredBankOfferCart } from '@/lib/deferred-bank-offer-cart';
import { useCartStore } from '@/stores/cart-store';
import type { PaymentMethodType } from './PaymentMethodSelector';

export function captureSubmittedCheckoutCart(
  paymentMethod: PaymentMethodType | null,
  scopedItemIds?: string[]
) {
  const { checkoutGeneration, cartWideNegotiationActive, items } =
    useCartStore.getState();
  const scopedSet =
    scopedItemIds && scopedItemIds.length > 0 ? new Set(scopedItemIds) : null;
  const filteredItems = scopedSet
    ? items.filter((item) => scopedSet.has(item.id))
    : items;
  return {
    itemsSnapshot: filteredItems.map((item) => ({
      ...item,
      // Cart variant attributes are flat string values.
      ...(item.variant_attributes && {
        variant_attributes: { ...item.variant_attributes },
      }),
    })),
    checkoutGenerationSnapshot: checkoutGeneration,
    groupNegotiationSnapshot: cartWideNegotiationActive,
    checkoutCartIdentity:
      paymentMethod === 'paystack' ? deferredBankOfferCart.capture() : null,
  };
}
