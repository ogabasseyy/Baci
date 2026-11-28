'use client';

import { useCart } from '@/hooks/cart';
import { generateCartItemId } from '@/hooks/cart/cart-storage';
import { findMergingCartLineIndex } from '@/hooks/cart/find-merging-cart-line';
import type { Product as CartProduct } from '@/lib/products';
import {
  buildCriticalCartAddOptions,
  type CriticalRouteOfferLike,
} from './critical-commerce-route-offer';
import type { ResolvedCriticalVariantSelection } from './critical-commerce-selection';

interface CriticalCommerceCartActionsInput {
  activeRouteOffer: CriticalRouteOfferLike | null;
  canAddToCart: boolean;
  effectivePurchasableVariantSelection: ResolvedCriticalVariantSelection | null;
  hasExactVariantSelection?: boolean;
  isQuerySelectionPending?: boolean;
  maxQuantity?: number | null;
  productForCart: CartProduct;
  quantity: number;
}

/**
 * Cart submission for the critical buy box. The add options are shared
 * between the pre-add existence check and the add itself so the
 * reported `quantityInCart` always agrees with the line the add merges
 * into.
 */
export function useCriticalCommerceCartActions({
  activeRouteOffer,
  canAddToCart,
  effectivePurchasableVariantSelection,
  hasExactVariantSelection,
  isQuerySelectionPending = false,
  maxQuantity = null,
  productForCart,
  quantity,
}: CriticalCommerceCartActionsInput) {
  // `cart` defaults for test doubles that stub only the cart actions.
  const {
    addToCart,
    awaitingTenantBinding = false,
    cart = [],
    removeFromCart,
    updateQuantity,
  } = useCart();
  const isMutationPending = isQuerySelectionPending || awaitingTenantBinding;
  const isExactSelection =
    !isMutationPending &&
    (hasExactVariantSelection ??
      (!productForCart.has_variants ||
        Boolean(effectivePurchasableVariantSelection)));
  const cartAddOptions = buildCriticalCartAddOptions({
    purchasableSelection: effectivePurchasableVariantSelection,
    productForCart,
    activeRouteOffer,
  });
  const mergingCartLineIndex = isExactSelection
    ? findMergingCartLineIndex(cart, productForCart, cartAddOptions)
    : -1;
  const mergingCartLine =
    mergingCartLineIndex >= 0 ? cart[mergingCartLineIndex] : undefined;
  const quantityInCart = mergingCartLine?.quantity ?? 0;
  const minimumQuantity = Math.max(
    1,
    mergingCartLine?.minimum_order_quantity ??
      productForCart.minimum_order_quantity ??
      1
  );
  const isAtMinCartQuantity =
    quantityInCart > 0 && quantityInCart <= minimumQuantity;
  const targetCartItemId =
    mergingCartLine?.cartItemId ||
    mergingCartLine?.id ||
    generateCartItemId(productForCart.id, cartAddOptions);
  const targetVariantId = mergingCartLine?.cartItemId
    ? undefined
    : mergingCartLine?.variantId;

  function handleAddToCart() {
    if (isMutationPending || !canAddToCart) {
      return;
    }

    addToCart(productForCart, quantity, cartAddOptions);
  }

  function handleIncrementCartQuantity() {
    if (
      isMutationPending ||
      !canAddToCart ||
      quantityInCart <= 0 ||
      (maxQuantity !== null && quantityInCart >= maxQuantity)
    ) {
      return;
    }

    // Increment via `addToCart` so live product stock/offer caps refresh before merging.
    addToCart(productForCart, 1, cartAddOptions);
  }

  function handleDecrementCartQuantity() {
    if (isMutationPending || quantityInCart <= 0) {
      return;
    }

    if (quantityInCart <= minimumQuantity) {
      removeFromCart?.(targetCartItemId, targetVariantId);
      return;
    }

    updateQuantity?.(targetCartItemId, quantityInCart - 1, targetVariantId);
  }

  return {
    handleAddToCart,
    handleDecrementCartQuantity,
    handleIncrementCartQuantity,
    isAtMinCartQuantity,
    quantityInCart,
  };
}
