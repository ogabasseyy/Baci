'use client';

import type { ComponentProps } from 'react';
import { CheckoutDeferredChunkBoundary } from './CheckoutDeferredChunkBoundary';
import { CheckoutDeferredModalLoadingFallback } from './CheckoutDeferredModalLoadingFallback';
import type { CryptoPaymentModal } from './CryptoPaymentModal';
import { createDeferredSlot } from './create-deferred-slot';

const useCryptoPaymentModal = createDeferredSlot(() =>
  import('./CryptoPaymentModal').then((module) => module.CryptoPaymentModal)
);

/** Lazily loads the crypto payment verification modal on demand with retryable chunk recovery. */
export function DeferredCryptoPaymentModal(
  props: ComponentProps<typeof CryptoPaymentModal>
) {
  const { Component, retry } = useCryptoPaymentModal();

  return (
    <CheckoutDeferredChunkBoundary
      modal
      manageResolvedFocus
      errorTitle="Unable to load crypto payment details"
      onDismiss={props.onCloseConfirm}
      onRetry={retry}
      loadingFallback={
        <CheckoutDeferredModalLoadingFallback
          label="Loading crypto payment details…"
          onDismiss={props.onCloseConfirm}
        />
      }
    >
      <Component {...props} />
    </CheckoutDeferredChunkBoundary>
  );
}
