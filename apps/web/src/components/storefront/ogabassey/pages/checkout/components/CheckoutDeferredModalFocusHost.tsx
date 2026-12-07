'use client';

import { type ReactNode, type RefObject, useEffect, useRef } from 'react';
import { CheckoutModalRecoveryTrap } from './CheckoutModalRecoveryTrap';
import { MODAL_FOCUSABLE_SELECTOR } from './modal-focusable-selector';

interface CheckoutDeferredModalFocusHostProps {
  children: ReactNode;
  onDismiss?: () => void;
  openerRef?: RefObject<HTMLElement | null>;
}

/** Claims and traps focus for a resolved deferred modal dialog even when its overlay lacks autofocus, restoring the opener on close. */
export function CheckoutDeferredModalFocusHost({
  children,
  onDismiss,
  openerRef,
}: CheckoutDeferredModalFocusHostProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const localOpenerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    if (
      !openerRef?.current?.isConnected &&
      !localOpenerRef.current?.isConnected
    ) {
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        active !== document.body &&
        !container.contains(active)
      ) {
        localOpenerRef.current = active;
      }
    }
    if (!container.contains(document.activeElement)) {
      const firstFocusable = container.querySelector<HTMLElement>(
        MODAL_FOCUSABLE_SELECTOR
      );
      (firstFocusable ?? container).focus();
    }
    return () => {
      const opener = openerRef?.current?.isConnected
        ? openerRef.current
        : localOpenerRef.current;
      if (
        opener?.isConnected &&
        (!document.activeElement ||
          document.activeElement === document.body ||
          container.contains(document.activeElement))
      ) {
        opener.focus();
      }
    };
  }, [openerRef]);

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
