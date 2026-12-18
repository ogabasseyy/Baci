'use client';

import type { ComponentProps } from 'react';
import { CheckoutDeferredChunkBoundary } from './CheckoutDeferredChunkBoundary';
import { CheckoutDeferredModalLoadingFallback } from './CheckoutDeferredModalLoadingFallback';
import type { CryptoSelectorModal } from './CryptoSelectorModal';
import { createDeferredSlot } from './create-deferred-slot';

const useCryptoSelectorModal = createDeferredSlot(() =>
  import('./CryptoSelectorModal').then((module) => module.CryptoSelectorModal)
);

export function DeferredCryptoSelectorModal(
  props: ComponentProps<typeof CryptoSelectorModal>
) {
  const { Component, retry } = useCryptoSelectorModal();

  return (
    <CheckoutDeferredChunkBoundary
      modal
      manageResolvedFocus
      errorTitle="Unable to load crypto selector"
      onDismiss={props.onClose}
      onRetry={retry}
      loadingFallback={
        <CheckoutDeferredModalLoadingFallback
          label="Loading crypto selector…"
          onDismiss={props.onClose}
        />
      }
    >
      <Component {...props} />
    </CheckoutDeferredChunkBoundary>
  );
}
