'use client';

import { type ComponentProps, lazy, useState } from 'react';
import { CheckoutDeferredChunkBoundary } from './CheckoutDeferredChunkBoundary';
import { CheckoutDeferredModalLoadingFallback } from './CheckoutDeferredModalLoadingFallback';
import type { DvaModal } from './DvaModal';

function createLazyDvaModal() {
  return lazy(() =>
    import('./DvaModal').then((module) => ({
      default: module.DvaModal,
    }))
  );
}

const InitialLazyModal = createLazyDvaModal();

/** Lazily loads the bank-transfer DVA modal only when opened, with retryable chunk recovery. */
export function DeferredDvaModal(props: ComponentProps<typeof DvaModal>) {
  const [LazyModal, setLazyModal] = useState(() => InitialLazyModal);

  return (
    <CheckoutDeferredChunkBoundary
      modal
      errorTitle="Unable to load bank transfer details"
      onDismiss={props.onClose}
      onRetry={() => setLazyModal(() => createLazyDvaModal())}
      loadingFallback={
        <CheckoutDeferredModalLoadingFallback label="Loading bank transfer details…" />
      }
    >
      <LazyModal {...props} />
    </CheckoutDeferredChunkBoundary>
  );
}
