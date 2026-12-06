'use client';

import { lazy } from 'react';
import { LazyErrorBoundaryShell } from '@/components/system/lazy-error-boundary-shell';

const AppErrorView = lazy(() => import('./app-error-view'));

function AppErrorFallback({ reset }: { reset: () => void }) {
  return (
    <main className="flex min-h-[60svh] items-center justify-center px-4 py-12 text-center">
      <section className="w-full max-w-md space-y-4 rounded-2xl border p-6">
        <h1 className="text-2xl font-bold">Something went wrong</h1>
        <p className="text-sm opacity-80">
          We encountered an unexpected error while loading this page.
        </p>
        <div className="flex flex-col gap-3 sm:flex-row sm:justify-center">
          <button
            type="button"
            onClick={reset}
            className="inline-flex h-11 items-center justify-center rounded-lg bg-foreground px-5 text-sm font-medium text-background cursor-pointer"
          >
            Try Again
          </button>
          <a
            href="/"
            className="inline-flex h-11 items-center justify-center rounded-lg border px-5 text-sm font-medium"
          >
            Return Home
          </a>
        </div>
      </section>
    </main>
  );
}

/** Lazy boundary wrapper so error reporting and UI stay off initial route JS. */
export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <LazyErrorBoundaryShell fallback={<AppErrorFallback reset={reset} />}>
      <AppErrorView error={error} reset={reset} />
    </LazyErrorBoundaryShell>
  );
}
