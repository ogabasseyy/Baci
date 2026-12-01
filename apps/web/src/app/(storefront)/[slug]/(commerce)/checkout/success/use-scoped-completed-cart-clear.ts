'use client';

import { useRef } from 'react';
import { consumeScopedCheckoutLineIds } from '@/components/storefront/ogabassey/pages/checkout/pod-checkout-subset';

/** Returns a stable callback that removes only checked-out lines on partial-group completion. */
export function useScopedCompletedCartClear(ops: {
  clearCart: () => void;
  removeFromCart?: (cartItemId: string) => void;
  sharedCartEnabled?: boolean;
  refreshSharedCart?: () => Promise<void>;
}): () => void {
  const opsRef = useRef(ops);
  opsRef.current = ops;

  const clearCompletedCartRef = useRef(() => {
    const current = opsRef.current;
    const scopedIds = consumeScopedCheckoutLineIds();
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
