'use client';

import { useRef } from 'react';
import { consumeScopedCheckoutOrderCleanup } from '@/components/storefront/ogabassey/pages/checkout/pod-checkout-subset';

/** Returns a stable callback that removes only checked-out lines once per verified order. */
export function useScopedCompletedCartClear(ops: {
  orderKey?: string | null;
  orderKeys?: readonly (string | null | undefined)[];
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
    const keys = [
      ...(current.orderKeys ?? []),
      ...(current.orderKey ? [current.orderKey] : []),
    ].filter(
      (key): key is string => typeof key === 'string' && key.trim().length > 0
    );

    if (keys.length === 0) {
      if (cleanedInMemoryRef.current) return;
      cleanedInMemoryRef.current = true;
      if (current.sharedCartEnabled) {
        void current.refreshSharedCart?.();
        return;
      }
      current.clearCart();
      return;
    }

    const result = consumeScopedCheckoutOrderCleanup(keys);
    if (result.status === 'already_cleaned') {
      return;
    }

    cleanedInMemoryRef.current = true;

    if (result.status === 'subset') {
      if (current.sharedCartEnabled) {
        void current.refreshSharedCart?.();
        return;
      }
      for (const id of result.lineIds) {
        current.removeFromCart?.(id);
      }
      return;
    }

    if (result.status === 'unknown' && current.sharedCartEnabled) {
      // Shared server cart already removed only the purchased lines on the server;
      // refresh instead of full-clearing so an unrecorded subset opened in a new tab
      // never wipes remaining server cart items.
      void current.refreshSharedCart?.();
      return;
    }

    current.clearCart();
  });

  return clearCompletedCartRef.current;
}
