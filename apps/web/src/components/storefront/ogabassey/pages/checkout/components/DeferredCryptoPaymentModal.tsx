'use client';

import { type ComponentProps, lazy, Suspense } from 'react';
import { CheckoutDeferredModalLoadingFallback } from './CheckoutDeferredModalLoadingFallback';

const LazyModal = lazy(() =>
  import('./CryptoPaymentModal').then((module) => ({
    default: module.CryptoPaymentModal,
  }))
);

/** Lazily loads the crypto payment verification modal on demand. */
export function DeferredCryptoPaymentModal(
  props: ComponentProps<typeof LazyModal>
) {
  return (
    <Suspense
      fallback={
        <CheckoutDeferredModalLoadingFallback label="Loading crypto payment details…" />
      }
    >
      <LazyModal {...props} />
    </Suspense>
  );
}
