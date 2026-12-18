'use client';

import { CheckoutModalRecoveryTrap } from './CheckoutModalRecoveryTrap';
import { useDeferredModalLoadingLifecycle } from './use-deferred-modal-loading-lifecycle';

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
  const { cancelButtonRef, dialogRef, handleDismiss } =
    useDeferredModalLoadingLifecycle(onDismiss);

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
