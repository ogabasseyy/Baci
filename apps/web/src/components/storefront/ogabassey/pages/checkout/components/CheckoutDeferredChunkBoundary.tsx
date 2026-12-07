'use client';

import { type ReactNode, Suspense, useRef } from 'react';
import { CheckoutDeferredModalFocusHost } from './CheckoutDeferredModalFocusHost';
import { CheckoutDeferredOpenerRestore } from './CheckoutDeferredOpenerRestore';
import {
  DeferredChunkErrorBoundary,
  type DeferredChunkErrorBoundaryProps,
} from './DeferredChunkErrorBoundary';
import { ModalOpenerFocusContext } from './modal-opener-focus-context';

interface CheckoutDeferredChunkBoundaryProps
  extends DeferredChunkErrorBoundaryProps {
  loadingFallback: ReactNode;
  manageResolvedFocus?: boolean;
}

/** Wraps a lazy checkout surface with Suspense loading, focus transfer for plain-div modals, and chunk-error UI. */
export function CheckoutDeferredChunkBoundary({
  children,
  loadingFallback,
  manageResolvedFocus = false,
  ...boundaryProps
}: CheckoutDeferredChunkBoundaryProps) {
  const openerRef = useRef<HTMLElement | null>(null);

  const content = boundaryProps.modal ? (
    manageResolvedFocus ? (
      <CheckoutDeferredModalFocusHost
        onDismiss={boundaryProps.onDismiss}
        openerRef={openerRef}
      >
        {children}
      </CheckoutDeferredModalFocusHost>
    ) : (
      <CheckoutDeferredOpenerRestore openerRef={openerRef}>
        {children}
      </CheckoutDeferredOpenerRestore>
    )
  ) : (
    children
  );

  return (
    <DeferredChunkErrorBoundary
      {...boundaryProps}
      openerRef={boundaryProps.modal ? openerRef : undefined}
    >
      <ModalOpenerFocusContext.Provider
        value={boundaryProps.modal ? openerRef : null}
      >
        <Suspense fallback={loadingFallback}>{content}</Suspense>
      </ModalOpenerFocusContext.Provider>
    </DeferredChunkErrorBoundary>
  );
}
