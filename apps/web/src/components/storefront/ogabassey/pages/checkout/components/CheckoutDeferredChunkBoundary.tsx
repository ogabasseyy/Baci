'use client';

import { type ReactNode, Suspense } from 'react';
import {
  DeferredChunkErrorBoundary,
  type DeferredChunkErrorBoundaryProps,
} from './DeferredChunkErrorBoundary';

interface CheckoutDeferredChunkBoundaryProps
  extends DeferredChunkErrorBoundaryProps {
  loadingFallback: ReactNode;
}

/** Wraps a lazy checkout surface with both Suspense loading and retryable chunk-error UI. */
export function CheckoutDeferredChunkBoundary({
  children,
  loadingFallback,
  ...boundaryProps
}: CheckoutDeferredChunkBoundaryProps) {
  return (
    <DeferredChunkErrorBoundary {...boundaryProps}>
      <Suspense fallback={loadingFallback}>{children}</Suspense>
    </DeferredChunkErrorBoundary>
  );
}
