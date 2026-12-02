'use client';

import { useRef } from 'react';
import {
  consumeScopedCheckoutLineIds,
  hasCompletedOrderCartCleanup,
  markCompletedOrderCartCleanup,
} from '@/components/storefront/ogabassey/pages/checkout/pod-checkout-subset';

/** Returns a stable callback that removes only checked-out lines once per verified order. */
export function useScopedCompletedCartClear(ops: {
  orderKey?: string | null;
  clearCart: () => void;
  removeFromCart?: (cartItemId: string) => void;
  sharedCartEnabled?: boolean;
  refreshSharedCart?: () => Promise<void>;
}): () => void {
  const opsRef = useRef(ops);
  opsRef.current = ops;
  const cleanedInMemoryRef = useRef(false);

  const clearCompletedCartRef = useRef(() => {
    const current = opsRef.current;
    const orderKey = current.orderKey?.trim() || null;
    if (orderKey && hasCompletedOrderCartCleanup(orderKey)) {
      return;
    }
    if (!orderKey && cleanedInMemoryRef.current) {
      return;
    }

    const scopedIds = consumeScopedCheckoutLineIds();
    cleanedInMemoryRef.current = true;
    markCompletedOrderCartCleanup(orderKey);

    if (!scopedIds) {
      current.clearCart();
      return;
    }
    if (current.sharedCartEnabled) {
      void current.refreshSharedCart?.();
      return;
    }
    for (const id of scopedIds) {
      current.removeFromCart?.(id);
    }
  });

  return clearCompletedCartRef.current;
}
