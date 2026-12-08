'use client';

import { Component, createRef, type ErrorInfo, type ReactNode } from 'react';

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
 * so shoppers can retry, reload, or dismiss instead of being stuck on the loading pill.
 */
export class SwapTradeInModalBoundary extends Component<
  SwapTradeInModalBoundaryProps,
  SwapTradeInModalBoundaryState
> {
  state: SwapTradeInModalBoundaryState = { hasError: false };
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
      document.addEventListener('keydown', this.handleDocumentKeyDown);
      this.retryButtonRef.current?.focus();
    }
  }

  componentDidUpdate(
    _prevProps: SwapTradeInModalBoundaryProps,
    prevState: SwapTradeInModalBoundaryState
  ): void {
    if (!prevState.hasError && this.state.hasError) {
      document.addEventListener('keydown', this.handleDocumentKeyDown);
      this.retryButtonRef.current?.focus();
    } else if (prevState.hasError && !this.state.hasError) {
      document.removeEventListener('keydown', this.handleDocumentKeyDown);
    }
  }

  componentWillUnmount(): void {
    document.removeEventListener('keydown', this.handleDocumentKeyDown);
  }

  private handleDocumentKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && this.state.hasError) {
      event.preventDefault();
      this.handleClose();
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
        role="alert"
        aria-live="assertive"
        style={{
          position: 'fixed',
          insetBlockEnd: '1rem',
          insetInlineEnd: '1rem',
          zIndex: 50,
          maxWidth: '24rem',
          padding: '1rem',
          borderRadius: '0.75rem',
          border: '1px solid var(--swap-line, rgba(43, 33, 28, 0.16))',
          background: 'var(--swap-paper, #fffaf6)',
          color: 'var(--swap-ink, #2b211c)',
          boxShadow: '0 16px 36px rgba(43, 33, 28, 0.18)',
        }}
      >
        <p style={{ margin: '0 0 0.75rem', fontSize: '0.875rem', fontWeight: 600 }}>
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
    );
  }
}
