'use client';

import { Component, createRef, type ErrorInfo, type ReactNode } from 'react';
import { CheckoutModalRecoveryTrap } from './checkout/components/CheckoutModalRecoveryTrap';

interface SwapTradeInModalBoundaryProps {
  children: ReactNode;
  onClose: () => void;
  onReload?: () => void;
  onRetry: () => void;
}

interface SwapTradeInModalBoundaryState {
  hasError: boolean;
  isChunkLoadError: boolean;
}

const CHUNK_LOAD_ERROR_PATTERN =
  /chunkloaderror|loading chunk|failed to fetch dynamically imported module|importing a module script failed/i;

function isChunkLoadFailure(error: Error): boolean {
  return (
    error.name === 'ChunkLoadError' ||
    CHUNK_LOAD_ERROR_PATTERN.test(error.message)
  );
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
  state: SwapTradeInModalBoundaryState = {
    hasError: false,
    isChunkLoadError: false,
  };
  private readonly dialogRef = createRef<HTMLDivElement>();
  private readonly primaryActionRef = createRef<HTMLButtonElement>();

  static getDerivedStateFromError(error: Error): SwapTradeInModalBoundaryState {
    return {
      hasError: true,
      isChunkLoadError: isChunkLoadFailure(error),
    };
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
      this.primaryActionRef.current?.focus();
    }
  }

  componentDidUpdate(
    _prevProps: SwapTradeInModalBoundaryProps,
    prevState: SwapTradeInModalBoundaryState
  ): void {
    if (!prevState.hasError && this.state.hasError) {
      this.primaryActionRef.current?.focus();
    }
  }

  private handleRetry = (): void => {
    this.setState({ hasError: false, isChunkLoadError: false });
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
    this.setState({ hasError: false, isChunkLoadError: false });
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
        style={{
          position: 'fixed',
          inset: 0,
          zIndex: 50,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '1rem',
          background:
            'var(--swap-overlay, color-mix(in srgb, var(--store-overlay, var(--store-background-text)) 48%, transparent))',
        }}
      >
        <CheckoutModalRecoveryTrap
          containerRef={this.dialogRef}
          onDismiss={this.handleClose}
        />
        <div
          style={{
            maxWidth: '24rem',
            width: '100%',
            padding: '1rem',
            borderRadius: '0.75rem',
            border: '1px solid var(--swap-line, var(--store-border))',
            background: 'var(--swap-paper, var(--store-background))',
            color: 'var(--swap-ink, var(--store-background-text))',
            boxShadow:
              '0 16px 36px var(--swap-shadow, color-mix(in srgb, var(--store-background-text) 18%, transparent))',
          }}
        >
          <p
            style={{
              margin: '0 0 0.75rem',
              fontSize: '0.875rem',
              fontWeight: 600,
            }}
          >
            {this.state.isChunkLoadError
              ? 'Could not load the trade-in estimator. Reload the page to get the latest version, or try again.'
              : 'Unable to open the trade-in estimator. Try again, or reload the page if the issue persists.'}
          </p>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            {this.state.isChunkLoadError ? (
              <>
                <button
                  ref={this.primaryActionRef}
                  type="button"
                  className="swap-button swap-button--primary"
                  onClick={this.handleReload}
                >
                  Reload page
                </button>
                <button
                  type="button"
                  className="swap-button"
                  onClick={this.handleRetry}
                >
                  Try again
                </button>
              </>
            ) : (
              <>
                <button
                  ref={this.primaryActionRef}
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
              </>
            )}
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
