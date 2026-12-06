'use client';

import { type ComponentProps, lazy, Suspense } from 'react';
import { CheckoutDeferredModalLoadingFallback } from './CheckoutDeferredModalLoadingFallback';

const LazyModal = lazy(() =>
  import('./DvaModal').then((module) => ({
    default: module.DvaModal,
  }))
);

/** Lazily loads the bank-transfer DVA modal only when opened. */
export function DeferredDvaModal(props: ComponentProps<typeof LazyModal>) {
  return (
    <Suspense
      fallback={
        <CheckoutDeferredModalLoadingFallback label="Loading bank transfer details…" />
      }
    >
      <LazyModal {...props} />
    </Suspense>
  );
}
