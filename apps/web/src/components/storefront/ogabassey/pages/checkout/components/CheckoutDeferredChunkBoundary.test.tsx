import { fireEvent, render, screen } from '@testing-library/react';
import { lazy, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CheckoutDeferredChunkBoundary } from './CheckoutDeferredChunkBoundary';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('CheckoutDeferredChunkBoundary', () => {
  it('renders an actionable modal recovery card when a lazy chunk rejects and recovers on retry', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const onDismiss = vi.fn();
    let shouldFail = true;

    function TestHarness() {
      const [LazyChild, setLazyChild] = useState(() =>
        lazy(async () => {
          if (shouldFail) {
            throw new Error('ChunkLoadError');
          }
          return {
            default: () => <button type="button">Loaded payment modal</button>,
          };
        })
      );

      return (
        <CheckoutDeferredChunkBoundary
          modal
          errorTitle="Unable to load crypto payment details"
          onDismiss={onDismiss}
          onRetry={() => {
            shouldFail = false;
            setLazyChild(() =>
              lazy(async () => ({
                default: () => (
                  <button type="button">Loaded payment modal</button>
                ),
              }))
            );
          }}
          loadingFallback={<span>Loading…</span>}
        >
          <LazyChild />
        </CheckoutDeferredChunkBoundary>
      );
    }

    render(<TestHarness />);

    expect(
      await screen.findByRole('dialog', {
        name: 'Unable to load crypto payment details',
      })
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onDismiss).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(
      await screen.findByRole('button', { name: 'Loaded payment modal' })
    ).toBeInTheDocument();
  });

  it('renders inline alert recovery when modal is false', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const FailingChild = lazy(async () => {
      throw new Error('Offline');
    });

    render(
      <CheckoutDeferredChunkBoundary
        errorTitle="Unable to load payment options"
        onRetry={vi.fn()}
        loadingFallback={<span>Loading…</span>}
      >
        <FailingChild />
      </CheckoutDeferredChunkBoundary>
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Unable to load payment options'
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
