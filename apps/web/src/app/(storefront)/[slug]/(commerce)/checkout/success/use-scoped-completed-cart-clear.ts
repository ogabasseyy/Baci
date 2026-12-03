'use client';

import { useRef } from 'react';
import { executeWebOrderCartCleanup } from '@/components/storefront/ogabassey/pages/checkout/pod-checkout-subset';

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

    cleanedInMemoryRef.current = true;
    executeWebOrderCartCleanup({
      orderKeys: keys,
      clearCart: current.clearCart,
      removeFromCart: current.removeFromCart,
      sharedCartEnabled: current.sharedCartEnabled,
      refreshSharedCart: current.refreshSharedCart,
    });
  });

  return clearCompletedCartRef.current;
}
