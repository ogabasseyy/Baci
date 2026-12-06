import { render, screen } from '@testing-library/react';
import { lazy } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LazyErrorBoundaryShell } from './lazy-error-boundary-shell';

describe('LazyErrorBoundaryShell', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders resolved children normally', async () => {
    const LazyOk = lazy(() =>
      Promise.resolve({ default: () => <div>Recovered view</div> })
    );

    render(
      <LazyErrorBoundaryShell fallback={<button type="button">Retry</button>}>
        <LazyOk />
      </LazyErrorBoundaryShell>
    );

    expect(await screen.findByText('Recovered view')).toBeInTheDocument();
  });

  it('keeps the fallback mounted when a lazy chunk rejects', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const FailingView = lazy(() =>
      Promise.reject(new Error('ChunkLoadError: failed to fetch'))
    );

    render(
      <LazyErrorBoundaryShell
        fallback={
          <div>
            <button type="button">Try Again</button>
            <a href="/">Go to Homepage</a>
          </div>
        }
      >
        <FailingView />
      </LazyErrorBoundaryShell>
    );

    expect(
      await screen.findByRole('button', { name: 'Try Again' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Go to Homepage' })
    ).toHaveAttribute('href', '/');
  });
});
