'use client';

import {
  Component,
  createRef,
  type ReactNode,
  Suspense,
  useEffect,
} from 'react';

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

function ModalEscapeEffect({ onDismiss }: { onDismiss?: () => void }) {
  useEffect(() => {
    if (!onDismiss) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onDismiss();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onDismiss]);
  return null;
}

class DeferredChunkErrorBoundary extends Component<
  BoundaryProps,
  BoundaryState
> {
  state: BoundaryState = { hasError: false };
  private readonly retryButtonRef = createRef<HTMLButtonElement>();
  private previousFocus: HTMLElement | null = null;

  static getDerivedStateFromError(): BoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error): void {
    console.error('Checkout deferred chunk failed to load:', error);
  }

  private focusRetryButton(): void {
    this.previousFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    this.retryButtonRef.current?.focus();
  }

  componentDidMount(): void {
    if (this.state.hasError) {
      this.focusRetryButton();
    }
  }

  componentDidUpdate(_prevProps: BoundaryProps, prevState: BoundaryState): void {
    if (!prevState.hasError && this.state.hasError) {
      this.focusRetryButton();
    } else if (prevState.hasError && !this.state.hasError) {
      this.previousFocus = null;
    }
  }

  componentWillUnmount(): void {
    if (this.state.hasError && this.previousFocus?.isConnected) {
      this.previousFocus.focus();
    }
    this.previousFocus = null;
  }

  private readonly handleRetry = () => {
    this.setState({ hasError: false });
    this.props.onRetry();
  };

  render(): ReactNode {
    if (!this.state.hasError) return this.props.children;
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
            ref={this.retryButtonRef}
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
    if (!this.props.modal) return card;
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label={this.props.errorTitle}
        className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--store-overlay)]/50 p-4"
      >
        <ModalEscapeEffect onDismiss={this.props.onDismiss} />
        {card}
      </div>
    );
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
