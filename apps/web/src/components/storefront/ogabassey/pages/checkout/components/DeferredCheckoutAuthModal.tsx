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

  return (
    <CheckoutDeferredChunkBoundary
      modal={props.isOpen}
      errorTitle="Unable to load sign-in dialog"
      onDismiss={() => props.onOpenChange(false)}
      onRetry={retry}
      loadingFallback={
        props.isOpen ? (
          <CheckoutDeferredModalLoadingFallback label="Loading sign-in dialog…" />
        ) : null
      }
    >
      <Component {...props} />
    </CheckoutDeferredChunkBoundary>
  );
}
