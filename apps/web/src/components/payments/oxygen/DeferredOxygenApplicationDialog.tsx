'use client';

import type { ComponentProps } from 'react';
import { CheckoutDeferredChunkBoundary } from '@/components/storefront/ogabassey/pages/checkout/components/CheckoutDeferredChunkBoundary';
import { createDeferredSlot } from '@/components/storefront/ogabassey/pages/checkout/components/create-deferred-slot';
import type { OxygenApplicationDialog } from './OxygenApplicationDialog';

const useOxygenApplicationDialog = createDeferredSlot(() =>
  import('./OxygenApplicationDialog').then(
    (module) => module.OxygenApplicationDialog
  )
);

/**
 * Lazily loads the Oxygen financing dialog (and its CSS modules + datepicker
 * stylesheet) only when resuming an Oxygen order, keeping ~46 KB of unused
 * Oxygen/datepicker CSS out of `/checkout`'s render-blocking `<head>` graph.
 */
export function DeferredOxygenApplicationDialog(
  props: ComponentProps<typeof OxygenApplicationDialog>
) {
  const { Component, retry } = useOxygenApplicationDialog();

  return (
    <CheckoutDeferredChunkBoundary
      errorTitle="Unable to load Oxygen financing"
      onRetry={retry}
      loadingFallback={
        <div
          role="status"
          aria-label="Loading Oxygen financing"
          className="space-y-3 py-4"
        >
          <div
            aria-hidden="true"
            className="h-12 rounded-xl border border-store-border bg-store-background-text/5 animate-pulse"
          />
          <div
            aria-hidden="true"
            className="h-24 rounded-xl border border-store-border bg-store-background-text/5 animate-pulse"
          />
        </div>
      }
    >
      <Component {...props} />
    </CheckoutDeferredChunkBoundary>
  );
}
