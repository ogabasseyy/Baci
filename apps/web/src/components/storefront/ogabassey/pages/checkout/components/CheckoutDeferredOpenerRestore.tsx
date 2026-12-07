'use client';

import { type ReactNode, type RefObject, useEffect } from 'react';

interface CheckoutDeferredOpenerRestoreProps {
  children: ReactNode;
  openerRef: RefObject<HTMLElement | null>;
}

/** Restores the preserved checkout opener on unmount for self-managed resolved dialogs when focus falls back to body. */
export function CheckoutDeferredOpenerRestore({
  children,
  openerRef,
}: CheckoutDeferredOpenerRestoreProps) {
  useEffect(() => {
    return () => {
      const opener = openerRef.current;
      if (
        opener?.isConnected &&
        (!document.activeElement ||
          document.activeElement === document.body ||
          !document.activeElement.isConnected)
      ) {
        opener.focus();
      }
    };
  }, [openerRef]);

  return <>{children}</>;
}
