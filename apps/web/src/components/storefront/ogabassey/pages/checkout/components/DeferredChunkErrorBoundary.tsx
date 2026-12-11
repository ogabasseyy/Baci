'use client';

import { Component, createRef, type ReactNode, type RefObject } from 'react';
import { CheckoutModalRecoveryTrap } from './CheckoutModalRecoveryTrap';

export interface DeferredChunkErrorBoundaryProps {
  children: ReactNode;
  errorTitle: string;
  modal?: boolean;
  onDismiss?: () => void;
  onRetry: () => void;
  openerRef?: RefObject<HTMLElement | null>;
}

interface BoundaryState {
  hasError: boolean;
}

/** Isolates deferred checkout chunk failures with retry, optional dismissal, and focus restoration. */
export class DeferredChunkErrorBoundary extends Component<
  DeferredChunkErrorBoundaryProps,
  BoundaryState
> {
  state: BoundaryState = { hasError: false };
  private readonly dialogRef = createRef<HTMLDivElement>();
  private readonly retryButtonRef = createRef<HTMLButtonElement>();
  private previousFocus: HTMLElement | null = null;

  static getDerivedStateFromError(): BoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error): void {
    console.error('Checkout deferred chunk failed to load:', error);
  }

  private captureOpenerFocus(): void {
    if (!this.previousFocus?.isConnected) {
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        active !== document.body &&
        !this.dialogRef.current?.contains(active)
      ) {
        this.previousFocus = active;
      }
    }
    if (
      this.props.openerRef &&
      this.previousFocus?.isConnected &&
      !this.props.openerRef.current?.isConnected
    ) {
      this.props.openerRef.current = this.previousFocus;
    }
  }

  componentDidMount(): void {
    this.captureOpenerFocus();
    if (this.state.hasError) {
      this.retryButtonRef.current?.focus();
    }
  }

  componentDidUpdate(
    _prevProps: DeferredChunkErrorBoundaryProps,
    prevState: BoundaryState
  ): void {
    if (!prevState.hasError && this.state.hasError) {
      if (!this.previousFocus?.isConnected) {
        this.captureOpenerFocus();
      }
      this.retryButtonRef.current?.focus();
    } else if (prevState.hasError && !this.state.hasError) {
      this.captureOpenerFocus();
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
        ref={this.dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={this.props.errorTitle}
        className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--store-overlay)]/50 p-4"
      >
        <CheckoutModalRecoveryTrap
          containerRef={this.dialogRef}
          onDismiss={this.props.onDismiss}
        />
        {card}
      </div>
    );
  }
}
