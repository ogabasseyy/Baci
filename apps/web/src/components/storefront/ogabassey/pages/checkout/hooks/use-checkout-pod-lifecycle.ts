'use client';

import type { PayOnDeliveryDestinationInput } from '@baci/shared/contracts';
import { useRef } from 'react';

export function resolvePodCheckoutDestination(
  delivery: {
    method: { selected?: string | null };
    quotes?: {
      selected?: {
        provider?: string | null;
        serviceTier?: string | null;
      } | null;
    };
    address: {
      isNewMode: boolean;
      selectedId?: string | number | null;
      addresses: readonly { id: string | number; state?: string | null }[];
    };
  },
  formState: {
    values: { newAddressState?: string | null };
  },
  merchantCountry: string
): PayOnDeliveryDestinationInput {
  const newState = formState.values.newAddressState;
  const state = delivery.address.isNewMode
    ? newState
    : delivery.address.addresses.find((a) => a.id === delivery.address.selectedId)
        ?.state || newState;
  const isMerchantPickupQuote =
    delivery.method.selected === 'pickup_station' &&
    delivery.quotes?.selected?.provider === 'MERCHANT' &&
    delivery.quotes?.selected?.serviceTier === 'pickup';
  return {
    deliveryMethod: isMerchantPickupQuote ? 'pickup' : delivery.method.selected,
    country: merchantCountry,
    state: state || undefined,
  };
}
import type { CartItem } from '@/hooks/cart';
import { sanitizeCartItems } from '@/lib/checkout/cart-entitlement-sanitizer';
import { deriveCheckoutCartModel } from '../derive-checkout-cart-model';
import {
  executeWebOrderCartCleanup,
  recordScopedCheckoutOrderCleanup,
  resolveSharedCartSubsetSelection,
} from '../pod-checkout-subset';
import {
  useActiveGroupPodEligibility,
  useCheckoutPodGroup,
} from './use-checkout-pod-scope';

type PodScope = ReturnType<typeof useCheckoutPodGroup>;

export function useCheckoutPodCartSession({
  cart,
  hasPriceNegotiation,
  sharedCartRef,
  groupParam,
  merchantId,
  merchantSlug,
  podMasterEnabled,
  currencyCode,
}: {
  cart: CartItem[];
  hasPriceNegotiation: boolean;
  sharedCartRef?: Parameters<typeof deriveCheckoutCartModel>[2];
  groupParam: string | null | undefined;
  merchantId?: string | null;
  merchantSlug?: string | null;
  podMasterEnabled: boolean;
  currencyCode: string;
}) {
  const podScope = useCheckoutPodGroup({
    cart: sanitizeCartItems(cart, hasPriceNegotiation),
    groupParam,
    merchantId,
    merchantSlug,
    podMasterEnabled,
    currencyCode,
  });
  return {
    podScope,
    cartModel: deriveCheckoutCartModel(
      podScope.groupedCart,
      hasPriceNegotiation,
      sharedCartRef
    ),
  };
}

/** Owns scoped POD eligibility, shared-cart subset line IDs, and partial completion cleanup. */
export function useCheckoutPodLifecycle({
  checkoutCart,
  clearCart,
  currencyCode,
  destination,
  discountAmount,
  merchantId,
  merchantSlug,
  podMasterEnabled,
  podScope,
  refreshSharedCart,
  removeFromCart,
  sharedCartEnabled,
}: {
  checkoutCart: CartItem[];
  clearCart: () => void;
  currencyCode: string;
  destination?: PayOnDeliveryDestinationInput | null;
  discountAmount: number;
  merchantId?: string | null;
  merchantSlug?: string | null;
  podMasterEnabled: boolean;
  podScope: PodScope;
  refreshSharedCart?: () => Promise<void>;
  removeFromCart?: (cartItemId: string) => void;
  sharedCartEnabled?: boolean;
}) {
  const lastOrderKeysRef = useRef<string[]>([]);

  const activePodAvailability = useActiveGroupPodEligibility({
    checkoutGroup: podScope.checkoutGroup,
    checkoutCart,
    discountAmount,
    destination,
    merchantId,
    merchantSlug,
    podMasterEnabled,
    currencyCode,
    fullEligibility: podScope.fullEligibility,
    fullLoading: podScope.fullLoading,
    fullFailed: podScope.fullFailed,
    hasEvaluableItems: podScope.hasEvaluableItems,
  });

  const subsetSelection = resolveSharedCartSubsetSelection(
    checkoutCart,
    podScope.isPartialGroup
  );
  const selectedSharedCartLineIds =
    subsetSelection.kind === 'subset' ? subsetSelection.lineIds : undefined;
  const hasUnresolvedSharedCartSubset = Boolean(
    sharedCartEnabled && subsetSelection.kind === 'missing_line_ids'
  );

  const clearCartForCheckout = () => {
    if (lastOrderKeysRef.current.length > 0) {
      const orderKeys = lastOrderKeysRef.current;
      lastOrderKeysRef.current = [];
      executeWebOrderCartCleanup({
        orderKeys,
        clearCart,
        removeFromCart,
        sharedCartEnabled,
        refreshSharedCart,
      });
      return;
    }
    if (!podScope.isPartialGroup) {
      if (podScope.checkoutGroup !== 'all' && podScope.scopedGroupBlocked) {
        if (sharedCartEnabled) {
          void refreshSharedCart?.();
        }
        return;
      }
      clearCart();
      return;
    }
    if (sharedCartEnabled) {
      void refreshSharedCart?.();
      return;
    }
    for (const item of checkoutCart) {
      removeFromCart?.(item.cartItemId);
    }
  };

  const recordOrderCleanup = (keys: readonly (string | null | undefined)[]) => {
    const valid = keys.filter(
      (k): k is string => typeof k === 'string' && k.trim().length > 0
    );
    if (valid.length > 0) {
      lastOrderKeysRef.current = valid;
    }
    recordScopedCheckoutOrderCleanup(
      keys,
      checkoutCart.map((item) => item.cartItemId),
      podScope.isPartialGroup
    );
  };

  const clearCartForOrder = (orderId: string) => {
    executeWebOrderCartCleanup({
      orderKeys: [orderId],
      clearCart,
      removeFromCart,
      sharedCartEnabled,
      refreshSharedCart,
    });
  };

  return {
    activePodAvailability,
    selectedSharedCartLineIds,
    hasUnresolvedSharedCartSubset,
    clearCartForCheckout,
    clearCartForOrder,
    recordOrderCleanup,
  };
}
