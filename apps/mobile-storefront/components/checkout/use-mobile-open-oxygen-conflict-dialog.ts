import type {
  OpenOxygenCheckoutOrder,
  OpenOxygenConflictChoice,
} from '@baci/shared/oxygen';
import { useEffect, useRef, useState } from 'react';

interface PendingOpenOxygenConflict {
  openOrder: OpenOxygenCheckoutOrder;
  resolve: (choice: OpenOxygenConflictChoice) => void;
}

export interface MobileOpenOxygenConflictDialogController {
  openOrder: OpenOxygenCheckoutOrder | null;
  requestChoice: (
    openOrder: OpenOxygenCheckoutOrder
  ) => Promise<OpenOxygenConflictChoice>;
  resolveChoice: (choice: OpenOxygenConflictChoice) => void;
}

/**
 * Coordinates the cross-platform Oxygen open-order conflict modal on mobile
 * and Expo Web, ensuring every opened prompt or post-unmount call settles cleanly.
 */
export function useMobileOpenOxygenConflictDialog(): MobileOpenOxygenConflictDialogController {
  const [openOrder, setOpenOrder] = useState<OpenOxygenCheckoutOrder | null>(
    null
  );
  const mountedRef = useRef(true);
  const pendingRef = useRef<PendingOpenOxygenConflict | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const pending = pendingRef.current;
      pendingRef.current = null;
      pending?.resolve('keep');
    };
  }, []);

  const requestChoice = (
    nextOpenOrder: OpenOxygenCheckoutOrder
  ): Promise<OpenOxygenConflictChoice> => {
    if (!mountedRef.current) {
      return Promise.resolve('keep');
    }

    if (pendingRef.current) {
      const previous = pendingRef.current;
      pendingRef.current = null;
      previous.resolve('keep');
    }

    return new Promise<OpenOxygenConflictChoice>((resolve) => {
      pendingRef.current = {
        openOrder: nextOpenOrder,
        resolve,
      };
      setOpenOrder(nextOpenOrder);
    });
  };

  const resolveChoice = (choice: OpenOxygenConflictChoice) => {
    const pending = pendingRef.current;
    pendingRef.current = null;
    if (mountedRef.current) {
      setOpenOrder(null);
    }
    pending?.resolve(mountedRef.current ? choice : 'keep');
  };

  return {
    openOrder,
    requestChoice,
    resolveChoice,
  };
}
