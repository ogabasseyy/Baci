'use client';

import { useEffect, useRef, useState } from 'react';
import type {
  OpenOxygenCheckoutOrder,
  OpenOxygenConflictChoice,
} from './open-oxygen-order-guard';

/**
 * Promise-backed dialog state for resolving an open unpaid Oxygen checkout
 * order conflict before submitting a duplicate order.
 */
export function useOpenOxygenConflictDialog() {
  const [openOrder, setOpenOrder] = useState<OpenOxygenCheckoutOrder | null>(
    null
  );
  const mountedRef = useRef(true);
  const resolverRef = useRef<
    ((choice: OpenOxygenConflictChoice) => void) | null
  >(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const resolver = resolverRef.current;
      resolverRef.current = null;
      resolver?.('keep');
    };
  }, []);

  const resolveConflict = (
    order: OpenOxygenCheckoutOrder
  ): Promise<OpenOxygenConflictChoice> => {
    if (!mountedRef.current) {
      return Promise.resolve('keep');
    }
    return new Promise((resolve) => {
      resolverRef.current?.('keep');
      resolverRef.current = resolve;
      setOpenOrder(order);
    });
  };

  const handleChoose = (choice: OpenOxygenConflictChoice) => {
    const resolver = resolverRef.current;
    resolverRef.current = null;
    setOpenOrder(null);
    resolver?.(choice);
  };

  return {
    openOrder,
    resolveConflict,
    handleChoose,
  };
}
