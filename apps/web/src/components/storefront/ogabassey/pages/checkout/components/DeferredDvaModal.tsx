'use client';

import type { ComponentProps } from 'react';
import { CheckoutDeferredChunkBoundary } from './CheckoutDeferredChunkBoundary';
import { CheckoutDeferredModalLoadingFallback } from './CheckoutDeferredModalLoadingFallback';
import { createDeferredSlot } from './create-deferred-slot';
import type { DvaModal } from './DvaModal';

const useDvaModal = createDeferredSlot(() =>
  import('./DvaModal').then((module) => module.DvaModal)
);

/** Lazily loads the bank-transfer DVA modal only when opened, with retryable chunk recovery. */
export function DeferredDvaModal(props: ComponentProps<typeof DvaModal>) {
  const { Component, retry } = useDvaModal();

  return (
    <CheckoutDeferredChunkBoundary
      modal
      manageResolvedFocus
      errorTitle="Unable to load bank transfer details"
      onDismiss={props.onClose}
      onRetry={retry}
      loadingFallback={
        <CheckoutDeferredModalLoadingFallback
          label="Loading bank transfer details…"
          onDismiss={props.onClose}
        />
      }
    >
      <Component {...props} />
    </CheckoutDeferredChunkBoundary>
  );
}
