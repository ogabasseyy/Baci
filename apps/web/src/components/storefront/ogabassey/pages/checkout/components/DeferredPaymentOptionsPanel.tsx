'use client';

import { type ComponentProps, lazy, useState } from 'react';
import { CheckoutDeferredChunkBoundary } from './CheckoutDeferredChunkBoundary';
import type { PaymentOptionsPanel } from './PaymentOptionsPanel';

function createLazyPaymentOptionsPanel() {
  return lazy(() =>
    import('./PaymentOptionsPanel').then((module) => ({
      default: module.PaymentOptionsPanel,
    }))
  );
}

function PaymentOptionsPanelSkeleton() {
  return (
    <div
      role="status"
      aria-label="Loading payment options"
      className="space-y-3"
    >
      <div className="h-16 rounded-xl border border-store-border bg-store-background-text/5 animate-pulse" />
      <div className="h-16 rounded-xl border border-store-border bg-store-background-text/5 animate-pulse" />
      <div className="h-16 rounded-xl border border-store-border bg-store-background-text/5 animate-pulse" />
    </div>
  );
}

const InitialLazyPaymentOptionsPanel = createLazyPaymentOptionsPanel();

/** Lazily loads the payment-method selector chunk once Step 3 opens, with retryable chunk recovery. */
export function DeferredPaymentOptionsPanel(
  props: ComponentProps<typeof PaymentOptionsPanel>
) {
  const [LazyPanel, setLazyPanel] = useState(
    () => InitialLazyPaymentOptionsPanel
  );

  return (
    <CheckoutDeferredChunkBoundary
      errorTitle="Unable to load payment options"
      onRetry={() => setLazyPanel(() => createLazyPaymentOptionsPanel())}
      loadingFallback={<PaymentOptionsPanelSkeleton />}
    >
      <LazyPanel {...props} />
    </CheckoutDeferredChunkBoundary>
  );
}
