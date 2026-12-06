'use client';

import type { ComponentProps } from 'react';
import type { CheckoutAuthModal } from '@/components/storefront/checkout-auth-modal';
import { CheckoutDeferredChunkBoundary } from './CheckoutDeferredChunkBoundary';
import { CheckoutDeferredModalLoadingFallback } from './CheckoutDeferredModalLoadingFallback';
import { createDeferredSlot } from './create-deferred-slot';

const useCheckoutAuthModal = createDeferredSlot(() =>
  import('@/components/storefront/checkout-auth-modal').then(
    (module) => module.CheckoutAuthModal
  )
);

export function DeferredCheckoutAuthModal(
  props: ComponentProps<typeof CheckoutAuthModal>
) {
  const { Component, retry } = useCheckoutAuthModal();

  if (!props.isOpen) {
    return null;
  }

  return (
    <CheckoutDeferredChunkBoundary
      modal
      errorTitle="Unable to load sign-in dialog"
      onDismiss={() => props.onOpenChange(false)}
      onRetry={retry}
      loadingFallback={
        <CheckoutDeferredModalLoadingFallback
          label="Loading sign-in dialog…"
          onDismiss={() => props.onOpenChange(false)}
        />
      }
    >
      <Component {...props} />
    </CheckoutDeferredChunkBoundary>
  );
}
