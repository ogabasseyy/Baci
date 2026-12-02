'use client';

import { useRef } from 'react';
import type { CartItem } from '@/hooks/cart';
import {
  executeWebOrderCartCleanup,
  markWebOrderCartCleaned,
  recordScopedCheckoutOrderCleanup,
  resolveSharedCartSubsetSelection,
} from '../pod-checkout-subset';
import {
  useActiveGroupPodEligibility,
  type useCheckoutPodGroup,
} from './use-checkout-pod-scope';

type PodScope = ReturnType<typeof useCheckoutPodGroup>;

/** Owns scoped POD eligibility, shared-cart subset line IDs, and partial completion cleanup. */
export function useCheckoutPodLifecycle({
  checkoutCart,
  clearCart,
  currencyCode,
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
      markWebOrderCartCleaned(lastOrderKeysRef.current);
      lastOrderKeysRef.current = [];
    }
    if (!podScope.isPartialGroup) {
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
