'use client';

import { type ReactNode, Suspense, useRef } from 'react';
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
  const openerRef = useRef<HTMLElement | null>(null);

  const content = boundaryProps.modal ? (
    <CheckoutDeferredModalFocusHost
      onDismiss={boundaryProps.onDismiss}
      openerRef={openerRef}
    >
      {children}
    </CheckoutDeferredModalFocusHost>
  ) : (
    children
  );

  return (
    <DeferredChunkErrorBoundary
      {...boundaryProps}
      openerRef={boundaryProps.modal ? openerRef : undefined}
    >
      <Suspense fallback={loadingFallback}>{content}</Suspense>
    </DeferredChunkErrorBoundary>
  );
}
