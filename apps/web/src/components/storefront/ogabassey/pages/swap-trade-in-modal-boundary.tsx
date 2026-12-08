'use client';

import {
  Component,
  createRef,
  type ErrorInfo,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';

interface SwapTradeInModalBoundaryProps {
  children: ReactNode;
  onClose: () => void;
  onReload?: () => void;
  onRetry: () => void;
}

interface SwapTradeInModalBoundaryState {
  hasError: boolean;
}

/**
 * Catches dynamic chunk-load or render failures inside the lazy TradeInModal
 * and renders a modal error dialog with focus trapping so shoppers can retry,
 * reload, or dismiss instead of being stuck on the loading pill.
 */
export class SwapTradeInModalBoundary extends Component<
  SwapTradeInModalBoundaryProps,
  SwapTradeInModalBoundaryState
> {
  state: SwapTradeInModalBoundaryState = { hasError: false };
  private readonly dialogRef = createRef<HTMLDivElement>();
  private readonly retryButtonRef = createRef<HTMLButtonElement>();

  static getDerivedStateFromError(): SwapTradeInModalBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(
      'Trade-in modal failed to load or render:',
      error,
      info.componentStack
    );
  }

  componentDidMount(): void {
    if (this.state.hasError) {
      this.retryButtonRef.current?.focus();
    }
  }

  componentDidUpdate(
    _prevProps: SwapTradeInModalBoundaryProps,
    prevState: SwapTradeInModalBoundaryState
  ): void {
    if (!prevState.hasError && this.state.hasError) {
      this.retryButtonRef.current?.focus();
    }
  }

  private handleDialogKeyDown = (
    event: ReactKeyboardEvent<HTMLDivElement>
  ): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      this.handleClose();
      return;
    }

    if (event.key !== 'Tab' || !this.dialogRef.current) {
      return;
    }

    const focusables = Array.from(
      this.dialogRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'
      )
    );
    if (focusables.length === 0) {
      event.preventDefault();
      return;
    }

    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (document.activeElement === this.dialogRef.current) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
      return;
    }
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  private handleRetry = (): void => {
    this.setState({ hasError: false });
    this.props.onRetry();
  };

  private handleReload = (): void => {
    if (this.props.onReload) {
      this.props.onReload();
      return;
    }
    window.location.reload();
  };

  private handleClose = (): void => {
    this.setState({ hasError: false });
    this.props.onClose();
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        ref={this.dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Trade-in estimator error"
        onKeyDown={this.handleDialogKeyDown}
        style={{
          position: 'fixed',
          inset: 0,
          zIndex: 50,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '1rem',
          background: 'rgba(20, 15, 13, 0.48)',
        }}
      >
        <div
          role="alert"
          aria-live="assertive"
          style={{
            maxWidth: '24rem',
            width: '100%',
            padding: '1rem',
            borderRadius: '0.75rem',
            border: '1px solid var(--swap-line, rgba(43, 33, 28, 0.16))',
            background: 'var(--swap-paper, #fffaf6)',
            color: 'var(--swap-ink, #2b211c)',
            boxShadow: '0 16px 36px rgba(43, 33, 28, 0.18)',
          }}
        >
          <p
            style={{
              margin: '0 0 0.75rem',
              fontSize: '0.875rem',
              fontWeight: 600,
            }}
          >
            Unable to open the trade-in estimator. Try again, or reload the page
            if the issue persists.
          </p>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button
              ref={this.retryButtonRef}
              type="button"
              className="swap-button swap-button--primary"
              onClick={this.handleRetry}
            >
              Try again
            </button>
            <button
              type="button"
              className="swap-button"
              onClick={this.handleReload}
            >
              Reload page
            </button>
            <button
              type="button"
              className="swap-button"
              onClick={this.handleClose}
            >
              Close
            </button>
          </div>
        </div>
      </div>
    );
  }
}
