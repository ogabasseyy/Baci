'use client';

import { Component, type ErrorInfo, type ReactNode } from 'react';

interface SwapTradeInModalBoundaryProps {
  children: ReactNode;
  onClose: () => void;
  onRetry: () => void;
}

interface SwapTradeInModalBoundaryState {
  hasError: boolean;
}

/**
 * Catches dynamic chunk-load or render failures inside the lazy TradeInModal
 * so shoppers can retry or dismiss instead of being stuck on the loading pill.
 */
export class SwapTradeInModalBoundary extends Component<
  SwapTradeInModalBoundaryProps,
  SwapTradeInModalBoundaryState
> {
  state: SwapTradeInModalBoundaryState = { hasError: false };

  static getDerivedStateFromError(): SwapTradeInModalBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Error UI provides explicit recovery controls without crashing the swap page.
  }

  private handleRetry = (): void => {
    this.setState({ hasError: false });
    this.props.onRetry();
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
          maxWidth: '22rem',
          padding: '1rem',
          borderRadius: '0.75rem',
          border: '1px solid var(--swap-line, rgba(43, 33, 28, 0.16))',
          background: 'var(--swap-paper, #fffaf6)',
          color: 'var(--swap-ink, #2b211c)',
          boxShadow: '0 16px 36px rgba(43, 33, 28, 0.18)',
        }}
      >
        <p style={{ margin: '0 0 0.75rem', fontSize: '0.875rem', fontWeight: 600 }}>
          Could not load the trade-in estimator. Check your connection and try
          again.
        </p>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="swap-button swap-button--primary"
            onClick={this.handleRetry}
          >
            Try again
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
