'use client';

import { type RefObject, useEffect } from 'react';
import { MODAL_FOCUSABLE_SELECTOR } from './modal-focusable-selector';

interface CheckoutModalRecoveryTrapProps {
  containerRef: RefObject<HTMLElement | null>;
  onDismiss?: () => void;
}

/** Confines Tab navigation inside the modal recovery surface and handles Escape dismissal. */
export function CheckoutModalRecoveryTrap({
  containerRef,
  onDismiss,
}: CheckoutModalRecoveryTrapProps) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (onDismiss) {
          event.preventDefault();
          onDismiss();
        }
        return;
      }

      if (event.key !== 'Tab') return;
      const container = containerRef.current;
      if (!container) return;

      const focusable = Array.from(
        container.querySelectorAll<HTMLElement>(MODAL_FOCUSABLE_SELECTOR)
      );
      if (focusable.length === 0) {
        event.preventDefault();
        if (!container.contains(document.activeElement)) {
          container.focus();
        }
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;

      if (!container.contains(active)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
        return;
      }

      if (event.shiftKey && (active === first || active === container)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [containerRef, onDismiss]);

  return null;
}
