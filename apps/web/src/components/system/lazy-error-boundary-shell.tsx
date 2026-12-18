'use client';

import { Component, type ReactNode, Suspense } from 'react';

interface LazyErrorBoundaryShellProps {
  children: ReactNode;
  fallback: ReactNode;
}

interface LazyErrorBoundaryShellState {
  hasError: boolean;
}

class LazyViewErrorBoundary extends Component<
  LazyErrorBoundaryShellProps,
  LazyErrorBoundaryShellState
> {
  state: LazyErrorBoundaryShellState = { hasError: false };

  static getDerivedStateFromError(): LazyErrorBoundaryShellState {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return this.props.fallback;
    }
    return this.props.children;
  }
}

/** Keeps an eager minimal recovery fallback mounted while lazy error UI loads or if its chunk fails. */
export function LazyErrorBoundaryShell({
  children,
  fallback,
}: LazyErrorBoundaryShellProps) {
  return (
    <LazyViewErrorBoundary fallback={fallback}>
      <Suspense fallback={fallback}>{children}</Suspense>
    </LazyViewErrorBoundary>
  );
}
