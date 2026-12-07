'use client';

import { useContext, useEffect, useRef } from 'react';
import { CheckoutModalRecoveryTrap } from './CheckoutModalRecoveryTrap';
import { ModalOpenerFocusContext } from './modal-opener-focus-context';

/** Blocking scrim while a deferred checkout dialog chunk loads. */
export function CheckoutDeferredModalLoadingFallback({
  ariaLabel = 'Loading checkout dialog',
  label = 'Loading dialog…',
  onDismiss,
}: {
  ariaLabel?: string;
  label?: string;
  onDismiss?: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const sharedOpenerRef = useContext(ModalOpenerFocusContext);
  const capturedOpenerRef = useRef(false);
  const dismissRequestedRef = useRef(false);
  const dismissResetTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!capturedOpenerRef.current) {
      capturedOpenerRef.current = true;
      const active = document.activeElement;
      if (
        !sharedOpenerRef?.current?.isConnected &&
        active instanceof HTMLElement &&
        active !== document.body
      ) {
        previousFocusRef.current = active;
      }
    }
    (cancelButtonRef.current ?? dialogRef.current)?.focus();
    return () => {
      if (dismissResetTimerRef.current !== null) {
        window.clearTimeout(dismissResetTimerRef.current);
        dismissResetTimerRef.current = null;
      }
      const opener = sharedOpenerRef?.current ?? previousFocusRef.current;
      if (dismissRequestedRef.current && opener?.isConnected) {
        opener.focus();
      }
    };
  }, [sharedOpenerRef]);

  const handleDismiss = onDismiss
    ? () => {
        dismissRequestedRef.current = true;
        if (dismissResetTimerRef.current !== null) {
          window.clearTimeout(dismissResetTimerRef.current);
        }
        dismissResetTimerRef.current = window.setTimeout(() => {
          dismissResetTimerRef.current = null;
          dismissRequestedRef.current = false;
        }, 0);
        onDismiss();
      }
    : undefined;

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-busy="true"
      aria-label={ariaLabel}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[var(--store-overlay)]/50"
    >
      <CheckoutModalRecoveryTrap
        containerRef={dialogRef}
        onDismiss={handleDismiss}
      />
      <div className="flex items-center gap-2">
        <span
          role="status"
          className="rounded-xl bg-[var(--store-background,#ffffff)] px-4 py-3 text-sm font-medium text-[var(--store-background-text,#111827)] shadow-lg"
        >
          {label}
        </span>
        {handleDismiss ? (
          <button
            ref={cancelButtonRef}
            type="button"
            onClick={handleDismiss}
            className="rounded-xl border border-[var(--store-border,#e5e7eb)] bg-[var(--store-background,#ffffff)] px-3 py-3 text-sm font-medium text-[var(--store-background-text,#111827)] shadow-lg"
          >
            Cancel
          </button>
        ) : null}
      </div>
    </div>
  );
}
