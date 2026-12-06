'use client';

import type { ComponentProps } from 'react';
import { CheckoutDeferredChunkBoundary } from './CheckoutDeferredChunkBoundary';
import { CheckoutDeferredModalLoadingFallback } from './CheckoutDeferredModalLoadingFallback';
import { createDeferredSlot } from './create-deferred-slot';
import type { WalletTransferConsentDialog } from './WalletTransferConsentDialog';

const useWalletTransferConsentDialog = createDeferredSlot(() =>
  import('./WalletTransferConsentDialog').then(
    (module) => module.WalletTransferConsentDialog
  )
);

export function DeferredWalletTransferConsentDialog(
  props: ComponentProps<typeof WalletTransferConsentDialog>
) {
  const { Component, retry } = useWalletTransferConsentDialog();

  return (
    <CheckoutDeferredChunkBoundary
      modal
      errorTitle="Unable to load account consent dialog"
      onDismiss={props.onDecline}
      onRetry={retry}
      loadingFallback={
        <CheckoutDeferredModalLoadingFallback
          label="Loading account consent dialog…"
          onDismiss={props.onDecline}
        />
      }
    >
      <Component {...props} />
    </CheckoutDeferredChunkBoundary>
  );
}
