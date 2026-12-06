'use client';

import { type ComponentProps, lazy, Suspense } from 'react';

const LazyPaymentOptionsPanel = lazy(() =>
  import('./PaymentOptionsPanel').then((module) => ({
    default: module.PaymentOptionsPanel,
  }))
);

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

/** Lazily loads the payment-method selector chunk once Step 3 opens. */
export function DeferredPaymentOptionsPanel(
  props: ComponentProps<typeof LazyPaymentOptionsPanel>
) {
  return (
    <Suspense fallback={<PaymentOptionsPanelSkeleton />}>
      <LazyPaymentOptionsPanel {...props} />
    </Suspense>
  );
}
