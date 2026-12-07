'use client';

import type { ComponentProps } from 'react';
import { CheckoutDeferredChunkBoundary } from './CheckoutDeferredChunkBoundary';
import { CheckoutDeferredModalLoadingFallback } from './CheckoutDeferredModalLoadingFallback';
import { createDeferredSlot } from './create-deferred-slot';
import type { WalletFundedTransferModal } from './WalletFundedTransferModal';

const useWalletFundedTransferModal = createDeferredSlot(() =>
  import('./WalletFundedTransferModal').then(
    (module) => module.WalletFundedTransferModal
  )
);

export function DeferredWalletFundedTransferModal(
  props: ComponentProps<typeof WalletFundedTransferModal>
) {
  const { Component, retry } = useWalletFundedTransferModal();

  return (
    <CheckoutDeferredChunkBoundary
      modal
      errorTitle="Unable to load transfer details"
      onDismiss={props.onClose}
      onRetry={retry}
      loadingFallback={
        <CheckoutDeferredModalLoadingFallback
          label="Loading transfer details…"
          onDismiss={props.onClose}
        />
      }
    >
      <Component {...props} />
    </CheckoutDeferredChunkBoundary>
  );
}
