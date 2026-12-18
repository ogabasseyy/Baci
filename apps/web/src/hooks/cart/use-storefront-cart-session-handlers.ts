'use client';

import type { Dispatch, RefObject, SetStateAction } from 'react';
import { logger } from '@/lib/logger';
import {
  getCartFromStorage,
  saveCartToStorage,
  saveCartWideNegotiationToStorage,
  saveMerchantSlugToStorage,
} from './cart-storage';
import type { CartItem } from './cart-types';
import { getMerchantCartState } from './merchant-cart-storage';
import {
  type OxygenPurchasedCartLine,
  removeOxygenPurchasedLines,
} from './oxygen-cart-completion';
import type { useStorefrontCartDelegation } from './use-storefront-cart-delegation';

type DelegatedActions = ReturnType<
  typeof useStorefrontCartDelegation
>['delegatedActions'];

/** Cart clearing and merchant-slug binding for the provider. */
export function useStorefrontCartSessionHandlers({
  awaitingTenantBindingRef,
  bumpSessionGeneration,
  cartWideNegotiationActive,
  cartRef,
  delegated,
  delegatedActions,
  initialMerchantSlug,
  merchantId,
  merchantSlug,
  merchantSlugRef,
  setCart,
  setCartWideNegotiationActive,
  setIsHydrated,
  setMerchantSlugState,
  sharedCartEnabled,
}: {
  awaitingTenantBindingRef?: RefObject<boolean>;
  bumpSessionGeneration: () => void;
  cartWideNegotiationActive: boolean;
  cartRef: RefObject<CartItem[]>;
  delegated: boolean;
  delegatedActions: DelegatedActions;
  initialMerchantSlug: string | null;
  merchantId: string | null;
  merchantSlug: string | null;
  merchantSlugRef: RefObject<string | null>;
  setCart: Dispatch<SetStateAction<CartItem[]>>;
  setCartWideNegotiationActive: (active: boolean) => void;
  setIsHydrated: Dispatch<SetStateAction<boolean>>;
  setMerchantSlugState: Dispatch<SetStateAction<string | null>>;
  sharedCartEnabled: boolean;
}) {
  const clearCart = () => {
    if (awaitingTenantBindingRef?.current) return;
    if (delegated) {
      // Server clear retains the cart identity, so the merchant binding
      // stays: only the group flag resets alongside the lines.
      delegatedActions.clearCart();
      logger.info({ message: 'Cart cleared' });
      return;
    }
    // Clear persisted state against the active merchant slug first — the
    // persistence effect runs after `merchantSlug` is nulled, so it would
    // otherwise write the cleared cart against the default key and leave the
    // merchant-scoped cart/group-negotiation state to rehydrate on refresh.
    const slugToClear = merchantSlug;
    saveCartToStorage([], slugToClear);
    saveCartWideNegotiationToStorage(false, slugToClear);
    setCart([]);
    // Keep the serialized add-probe ref aligned: a same-tick add after
    // this clear must probe against the empty cart, not the stale one.
    cartRef.current = [];
    merchantSlugRef.current = null;
    setMerchantSlugState(null);
    saveMerchantSlugToStorage(null);
    setCartWideNegotiationActive(false);
    logger.info({ message: 'Cart cleared' });
  };

  const setMerchantSlug = (slug: string) => {
    if (awaitingTenantBindingRef?.current) return;
    if (merchantSlugRef.current === slug) {
      saveMerchantSlugToStorage(slug);
      return;
    }

    merchantSlugRef.current = slug;
    setMerchantSlugState(slug);
    saveMerchantSlugToStorage(slug);
    // Every slug change fences the previous shared session; the hook
    // re-adopts under the new generation when the slug stays enrolled.
    bumpSessionGeneration();
    const nextDelegated =
      sharedCartEnabled &&
      merchantId !== null &&
      initialMerchantSlug !== null &&
      slug === initialMerchantSlug;
    if (nextDelegated) {
      setCartWideNegotiationActive(false);
      return;
    }
    const merchantCartState = getMerchantCartState(slug);
    setCart(merchantCartState.cart);
    // Same-tick adds after a merchant switch must probe against the
    // newly loaded cart, not the previous merchant's lines.
    cartRef.current = merchantCartState.cart;
    setCartWideNegotiationActive(merchantCartState.cartWideNegotiationActive);
    setIsHydrated(true);
  };
  const completeOxygenPurchasedLines = (
    expectedSlug: string,
    lines: OxygenPurchasedCartLine[]
  ) => {
    if (
      awaitingTenantBindingRef?.current ||
      delegated ||
      merchantSlugRef.current !== expectedSlug ||
      !lines.length
    )
      return;
    // Refuse to overwrite a newer or not-yet-persisted local snapshot.
    if (
      JSON.stringify(getCartFromStorage(expectedSlug)) !==
      JSON.stringify(cartRef.current)
    )
      return;
    // One replacement identity per purchased line is shared by the ref and
    // state updates. A later tab cannot subtract this purchase twice.
    const residualIds = new Map(
      lines.map((line) => [line.instanceId, globalThis.crypto.randomUUID()])
    );
    const next = removeOxygenPurchasedLines(
      cartRef.current,
      lines,
      residualIds
    );
    if (JSON.stringify(next) === JSON.stringify(cartRef.current)) return;
    cartRef.current = next;
    setCart((previous) => {
      const remaining = removeOxygenPurchasedLines(
        previous,
        lines,
        residualIds
      );
      return cartWideNegotiationActive
        ? remaining.map((item) => ({
            ...item,
            negotiatedPrice: undefined,
            negotiationStatus: undefined,
          }))
        : remaining;
    });
    setCartWideNegotiationActive(false);
  };
  return { clearCart, setMerchantSlug, completeOxygenPurchasedLines };
}
