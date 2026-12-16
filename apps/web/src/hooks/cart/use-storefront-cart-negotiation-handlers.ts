'use client';

import {
  type AssurancePlanId,
  computeAssuranceFeeForItem,
  isAccessoryOrGiftItem,
  isAssuranceEligibleItem,
} from '@baci/shared/insurance';
import {
  type Dispatch,
  type RefObject,
  type SetStateAction,
  useState,
} from 'react';
import { DEFAULT_ASSURANCE_RATE } from '@/lib/checkout/constants';
import type { CartItem } from './cart-types';
import type { useStorefrontCartDelegation } from './use-storefront-cart-delegation';

export function computeCartLineAssuranceCost(
  item: Pick<
    CartItem,
    'hasAssurance' | 'assurancePlanId' | 'assuranceRate' | 'quantity'
  >,
  unitPrice: number
): number {
  if (!item.hasAssurance) return 0;
  if (item.assurancePlanId) {
    return computeAssuranceFeeForItem({
      unitPrice,
      quantity: item.quantity,
      planId: item.assurancePlanId,
    });
  }
  return (
    unitPrice * item.quantity * (item.assuranceRate ?? DEFAULT_ASSURANCE_RATE)
  );
}

export function buildStorefrontCartView(
  localCart: CartItem[],
  shared: { cart: CartItem[]; cartTotal: number } | undefined,
  resolveWithPlans: (items: CartItem[]) => CartItem[]
): { resolvedCart: CartItem[]; resolvedCartTotal: number } {
  const baseCart = shared?.cart ?? localCart;
  const resolvedCart = resolveWithPlans(baseCart);
  if (shared) {
    const hasFixed = resolvedCart.some(
      (item) => item.hasAssurance && item.assurancePlanId
    );
    if (!hasFixed) return { resolvedCart, resolvedCartTotal: shared.cartTotal };
  }
  const resolvedCartTotal = resolvedCart.reduce((total, item) => {
    const itemPrice = item.negotiatedPrice ?? item.price;
    return (
      total +
      itemPrice * item.quantity +
      computeCartLineAssuranceCost(item, itemPrice)
    );
  }, 0);
  return { resolvedCart, resolvedCartTotal };
}

type DelegatedActions = ReturnType<
  typeof useStorefrontCartDelegation
>['delegatedActions'];

export type CartItemAssuranceCandidate = Pick<
  CartItem,
  | 'name'
  | 'brand'
  | 'category'
  | 'category_slug'
  | 'categories'
  | 'quizAwardId'
  | 'quizVoucherToken'
>;

export function isCartItemAssuranceEligible(
  item: CartItemAssuranceCandidate,
  effectivePrice: number
): boolean {
  const assuranceInput = {
    name: item.name,
    brand: item.brand,
    category: item.category ?? item.categories?.name ?? null,
    categorySlug: item.category_slug ?? item.categories?.slug ?? null,
    price: effectivePrice,
    isQuizGift: Boolean(item.quizAwardId || item.quizVoucherToken),
  };
  return (
    !isAccessoryOrGiftItem(assuranceInput) &&
    isAssuranceEligibleItem(assuranceInput)
  );
}

/** Smart-cart negotiation and assurance handlers for the provider. */
export function useStorefrontCartNegotiationHandlers({
  awaitingTenantBindingRef,
  cart,
  cartWideNegotiationActiveRef,
  delegated,
  delegatedActions,
  enableSmartCartPro,
  setCart,
  setCartWideNegotiationActive,
  setShowUpsell,
  sharedCart,
}: {
  awaitingTenantBindingRef?: RefObject<boolean>;
  cart: CartItem[];
  cartWideNegotiationActiveRef: RefObject<boolean>;
  delegated: boolean;
  delegatedActions: DelegatedActions;
  enableSmartCartPro: boolean;
  setCart: Dispatch<SetStateAction<CartItem[]>>;
  setCartWideNegotiationActive: (active: boolean) => void;
  setShowUpsell: Dispatch<SetStateAction<boolean>>;
  sharedCart?: CartItem[];
}) {
  const applyNegotiatedPrice = (cartItemId: string, newPrice: number) => {
    if (!enableSmartCartPro || awaitingTenantBindingRef?.current) return;
    if (delegated) {
      delegatedActions.applyNegotiatedPrice(cartItemId, newPrice);
      return;
    }
    const wasGroupActive = cartWideNegotiationActiveRef.current;
    setCart((previousCart) => {
      // If a cart-wide deal was active, clear the proportional group prices from
      // the other lines first so only this line keeps a negotiation.
      const base = wasGroupActive
        ? previousCart.map((item) =>
            item.negotiatedPrice === undefined &&
            item.negotiationStatus === undefined
              ? item
              : {
                  ...item,
                  negotiatedPrice: undefined,
                  negotiationStatus: undefined,
                }
          )
        : previousCart;
      return base.map((item) =>
        item.cartItemId === cartItemId
          ? {
              ...item,
              negotiatedPrice: newPrice,
              negotiationStatus: 'accepted',
              hasAssurance:
                Boolean(item.hasAssurance) &&
                isCartItemAssuranceEligible(item, newPrice),
            }
          : item
      );
    });
    // Individual-line negotiation — not a group deal.
    setCartWideNegotiationActive(false);
  };

  const clearNegotiatedPrice = (cartItemId: string) => {
    if (!enableSmartCartPro || awaitingTenantBindingRef?.current) return;
    if (delegated) {
      delegatedActions.clearNegotiatedPrice(cartItemId);
      return;
    }
    setCart((previousCart) =>
      previousCart.map((item) =>
        item.cartItemId === cartItemId
          ? {
              ...item,
              negotiatedPrice: undefined,
              negotiationStatus: undefined,
            }
          : item
      )
    );
    setCartWideNegotiationActive(false);
  };

  const applyCartWideNegotiation = (newTotal: number) => {
    if (!enableSmartCartPro || awaitingTenantBindingRef?.current) return;

    if (delegated) {
      delegatedActions.applyCartWideNegotiation(newTotal);
      return;
    }

    const currentTotal = cart.reduce((sum, item) => {
      const price = item.negotiatedPrice ?? item.price;
      return sum + price * item.quantity;
    }, 0);
    if (currentTotal <= 0) return;

    const ratio = newTotal / currentTotal;
    setCart((previousCart) =>
      previousCart.map((item) => {
        const nextPrice = (item.negotiatedPrice ?? item.price) * ratio;
        return {
          ...item,
          negotiatedPrice: nextPrice,
          negotiationStatus: 'accepted',
          hasAssurance:
            Boolean(item.hasAssurance) &&
            isCartItemAssuranceEligible(item, nextPrice),
        };
      })
    );
    setCartWideNegotiationActive(true);
  };

  const [delegatedAssurancePlans, setDelegatedAssurancePlans] = useState<
    Record<string, AssurancePlanId>
  >({});

  const toggleAssurance = (cartItemId: string) => {
    if (!enableSmartCartPro || awaitingTenantBindingRef?.current) return;
    if (delegated) {
      delegatedActions.toggleAssurance(cartItemId);
      return;
    }
    setCart((previousCart) =>
      previousCart.map((item) => {
        if (item.cartItemId !== cartItemId) return item;
        if (item.hasAssurance) {
          return { ...item, hasAssurance: false };
        }
        const effectivePrice = item.negotiatedPrice ?? item.price;
        return {
          ...item,
          hasAssurance: isCartItemAssuranceEligible(item, effectivePrice),
        };
      })
    );
  };

  const selectAssurancePlan = (cartItemId: string, planId: AssurancePlanId) => {
    if (!enableSmartCartPro || awaitingTenantBindingRef?.current) return;
    if (delegated) {
      setDelegatedAssurancePlans((prev) => ({ ...prev, [cartItemId]: planId }));
      const line = (sharedCart ?? cart).find(
        (item) => item.cartItemId === cartItemId
      );
      if (line && !line.hasAssurance) {
        delegatedActions.toggleAssurance(cartItemId);
      }
      return;
    }
    setCart((previousCart) =>
      previousCart.map((item) => {
        if (item.cartItemId !== cartItemId) return item;
        const effectivePrice = item.negotiatedPrice ?? item.price;
        if (!isCartItemAssuranceEligible(item, effectivePrice)) return item;
        return {
          ...item,
          hasAssurance: true,
          assurancePlanId: planId,
        };
      })
    );
  };

  const resolveCartWithAssurancePlans = (items: CartItem[]): CartItem[] =>
    delegated
      ? items.map((item) =>
          item.hasAssurance && delegatedAssurancePlans[item.cartItemId]
            ? {
                ...item,
                assurancePlanId: delegatedAssurancePlans[item.cartItemId],
              }
            : item
        )
      : items;

  const dismissUpsell = () => {
    setShowUpsell(false);
  };
  return {
    applyCartWideNegotiation,
    applyNegotiatedPrice,
    clearNegotiatedPrice,
    dismissUpsell,
    resolveCartWithAssurancePlans,
    selectAssurancePlan,
    toggleAssurance,
  };
}
