'use client';

import { Component, type ReactNode, Suspense } from 'react';

interface BoundaryProps {
  children: ReactNode;
  errorTitle: string;
  modal?: boolean;
  onDismiss?: () => void;
  onRetry: () => void;
}

interface BoundaryState {
  hasError: boolean;
}

class DeferredChunkErrorBoundary extends Component<
  BoundaryProps,
  BoundaryState
> {
  state: BoundaryState = { hasError: false };

  static getDerivedStateFromError(): BoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error): void {
    console.error('Checkout deferred chunk failed to load:', error);
  }

  private readonly handleRetry = () => {
    this.setState({ hasError: false });
    this.props.onRetry();
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const card = (
      <div
        role="alert"
        className="w-full max-w-md rounded-xl border border-[var(--store-border,#e5e7eb)] bg-[var(--store-background,#ffffff)] p-4 text-sm text-[var(--store-background-text,#111827)] shadow-sm"
      >
        <p className="font-semibold">{this.props.errorTitle}</p>
        <p className="mt-1 opacity-80">
          Please check your connection and try again.
        </p>
        <div className="mt-3 flex items-center gap-2">
          <button
            type="button"
            onClick={this.handleRetry}
            className="rounded-lg bg-[var(--store-primary,#dc2626)] px-3 py-1.5 font-medium text-[var(--store-primary-text,#ffffff)]"
          >
            Try again
          </button>
          {this.props.onDismiss ? (
            <button
              type="button"
              onClick={this.props.onDismiss}
              className="rounded-lg border border-[var(--store-border,#e5e7eb)] px-3 py-1.5 font-medium"
            >
              Close
            </button>
          ) : null}
        </div>
      </div>
    );

    if (this.props.modal) {
      return (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={this.props.errorTitle}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--store-overlay)]/50 p-4"
        >
          {card}
        </div>
      );
    }

    return card;
  }
}

interface CheckoutDeferredChunkBoundaryProps extends BoundaryProps {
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
