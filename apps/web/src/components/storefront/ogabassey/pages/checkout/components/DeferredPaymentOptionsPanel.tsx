'use client';

import type { ComponentProps } from 'react';
import { CheckoutDeferredChunkBoundary } from './CheckoutDeferredChunkBoundary';
import { createDeferredSlot } from './create-deferred-slot';
import type { PaymentOptionsPanel } from './PaymentOptionsPanel';

const usePaymentOptionsPanel = createDeferredSlot(() =>
  import('./PaymentOptionsPanel').then((module) => module.PaymentOptionsPanel)
);

function PaymentOptionsPanelSkeleton() {
  return (
    <div
      role="status"
      aria-label="Loading payment options"
      className="space-y-3"
    >
      <div
        aria-hidden="true"
        className="h-16 rounded-xl border border-store-border bg-store-background-text/5 animate-pulse"
      />
      <div
        aria-hidden="true"
        className="h-16 rounded-xl border border-store-border bg-store-background-text/5 animate-pulse"
      />
      <div
        aria-hidden="true"
        className="h-16 rounded-xl border border-store-border bg-store-background-text/5 animate-pulse"
      />
    </div>
  );
}

/** Lazily loads the payment-method selector chunk once Step 3 opens, with retryable chunk recovery. */
export function DeferredPaymentOptionsPanel(
  props: ComponentProps<typeof PaymentOptionsPanel>
) {
  const { Component, retry } = usePaymentOptionsPanel();

  return (
    <CheckoutDeferredChunkBoundary
      errorTitle="Unable to load payment options"
      onRetry={retry}
      loadingFallback={<PaymentOptionsPanelSkeleton />}
    >
      <Component {...props} />
    </CheckoutDeferredChunkBoundary>
  );
}
