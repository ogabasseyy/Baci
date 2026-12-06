'use client';

import { lazy } from 'react';
import { LazyErrorBoundaryShell } from '@/components/system/lazy-error-boundary-shell';

const GlobalErrorView = lazy(() => import('./global-error-view'));

function GlobalErrorFallback() {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: '100vh',
          display: 'grid',
          placeItems: 'center',
          fontFamily: 'system-ui, -apple-system, sans-serif',
          padding: '1rem',
        }}
      >
        <main style={{ maxWidth: '28rem', textAlign: 'center' }}>
          <h1 style={{ fontSize: '1.5rem', marginBottom: '0.5rem' }}>
            Critical Error
          </h1>
          <p style={{ marginBottom: '1.25rem', opacity: 0.8 }}>
            A critical system error occurred. Please try refreshing the page.
          </p>
          <div
            style={{
              display: 'flex',
              gap: '0.75rem',
              justifyContent: 'center',
              flexWrap: 'wrap',
            }}
          >
            <button
              type="button"
              onClick={() => window.location.reload()}
              style={{
                padding: '0.625rem 1.25rem',
                borderRadius: '0.5rem',
                border: '1px solid currentColor',
                background: 'transparent',
                cursor: 'pointer',
              }}
            >
              Reload Page
            </button>
            <a
              href="/"
              style={{
                padding: '0.625rem 1.25rem',
                borderRadius: '0.5rem',
                border: '1px solid currentColor',
                textDecoration: 'none',
                color: 'inherit',
              }}
            >
              Return Home
            </a>
          </div>
        </main>
      </body>
    </html>
  );
}

/** Lazy global boundary wrapper so error reporting and UI stay off initial JS. */
export default function GlobalError({
  error,
}: {
  error: Error & { digest?: string };
}) {
  return (
    <LazyErrorBoundaryShell fallback={<GlobalErrorFallback />}>
      <GlobalErrorView error={error} />
    </LazyErrorBoundaryShell>
  );
}
