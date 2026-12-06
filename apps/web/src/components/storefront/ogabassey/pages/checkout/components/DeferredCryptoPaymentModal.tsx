'use client';

import { type ComponentProps, lazy, useState } from 'react';
import { CheckoutDeferredChunkBoundary } from './CheckoutDeferredChunkBoundary';
import { CheckoutDeferredModalLoadingFallback } from './CheckoutDeferredModalLoadingFallback';
import type { CryptoPaymentModal } from './CryptoPaymentModal';

function createLazyCryptoModal() {
  return lazy(() =>
    import('./CryptoPaymentModal').then((module) => ({
      default: module.CryptoPaymentModal,
    }))
  );
}

const InitialLazyModal = createLazyCryptoModal();

/** Lazily loads the crypto payment verification modal on demand with retryable chunk recovery. */
export function DeferredCryptoPaymentModal(
  props: ComponentProps<typeof CryptoPaymentModal>
) {
  const [LazyModal, setLazyModal] = useState(() => InitialLazyModal);

  return (
    <CheckoutDeferredChunkBoundary
      modal
      errorTitle="Unable to load crypto payment details"
      onDismiss={props.onClose}
      onRetry={() => setLazyModal(() => createLazyCryptoModal())}
      loadingFallback={
        <CheckoutDeferredModalLoadingFallback label="Loading crypto payment details…" />
      }
    >
      <LazyModal {...props} />
    </CheckoutDeferredChunkBoundary>
  );
}
