'use client';

import { type ReactNode, Suspense } from 'react';
import { CheckoutDeferredModalFocusHost } from './CheckoutDeferredModalFocusHost';
import {
  DeferredChunkErrorBoundary,
  type DeferredChunkErrorBoundaryProps,
} from './DeferredChunkErrorBoundary';

interface CheckoutDeferredChunkBoundaryProps
  extends DeferredChunkErrorBoundaryProps {
  loadingFallback: ReactNode;
}

/** Wraps a lazy checkout surface with Suspense loading, focus transfer for modals, and chunk-error UI. */
export function CheckoutDeferredChunkBoundary({
  children,
  loadingFallback,
  ...boundaryProps
}: CheckoutDeferredChunkBoundaryProps) {
  const content = boundaryProps.modal ? (
    <CheckoutDeferredModalFocusHost onDismiss={boundaryProps.onDismiss}>
      {children}
    </CheckoutDeferredModalFocusHost>
  ) : (
    children
  );

  return (
    <DeferredChunkErrorBoundary {...boundaryProps}>
      <Suspense fallback={loadingFallback}>{content}</Suspense>
    </DeferredChunkErrorBoundary>
  );
}
