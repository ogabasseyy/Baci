'use client';

import { useEffect } from 'react';

/** Blocking scrim while a deferred checkout dialog chunk loads. */
export function CheckoutDeferredModalLoadingFallback({
  label = 'Loading dialog…',
  onDismiss,
}: {
  label?: string;
  onDismiss?: () => void;
}) {
  useEffect(() => {
    if (!onDismiss) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onDismiss();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onDismiss]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-busy="true"
      aria-label={label}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[var(--store-overlay)]/50"
    >
      <div className="flex items-center gap-3 rounded-xl bg-[var(--store-background,#ffffff)] px-4 py-3 text-sm font-medium text-[var(--store-background-text,#111827)] shadow-lg">
        <span role="status">{label}</span>
        {onDismiss ? (
          <button
            type="button"
            onClick={onDismiss}
            className="rounded-md border border-[var(--store-border,#e5e7eb)] px-2 py-0.5 text-xs"
          >
            Cancel
          </button>
        ) : null}
      </div>
    </div>
  );
}
