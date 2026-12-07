'use client';

import { type ReactNode, useEffect, useRef } from 'react';
import {
  CheckoutModalRecoveryTrap,
  MODAL_FOCUSABLE_SELECTOR,
} from './CheckoutModalRecoveryTrap';

interface CheckoutDeferredModalFocusHostProps {
  children: ReactNode;
  onDismiss?: () => void;
}

/** Claims and traps focus for a resolved deferred modal dialog even when its overlay lacks autofocus. */
export function CheckoutDeferredModalFocusHost({
  children,
  onDismiss,
}: CheckoutDeferredModalFocusHostProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    if (!container.contains(document.activeElement)) {
      const firstFocusable = container.querySelector<HTMLElement>(
        MODAL_FOCUSABLE_SELECTOR
      );
      (firstFocusable ?? container).focus();
    }
  }, []);

  return (
    <div ref={containerRef} tabIndex={-1}>
      <CheckoutModalRecoveryTrap
        containerRef={containerRef}
        onDismiss={onDismiss}
      />
      {children}
    </div>
  );
}
