import { act, render, screen } from '@testing-library/react';
import { type JSX, useEffect } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { CheckoutDeferredChunkBoundary } from './CheckoutDeferredChunkBoundary';
import { createDeferredSlot } from './create-deferred-slot';

describe('createDeferredSlot', () => {
  it('resolves asynchronously, keeps component identity stable, and reuses the resolved component synchronously on remount', async () => {
    const mountCount = vi.fn();
    let resolveLoader!: (
      comp: ({ label }: { label: string }) => JSX.Element
    ) => void;
    const loader = vi.fn(
      () =>
        new Promise<({ label }: { label: string }) => JSX.Element>(
          (resolve) => {
            resolveLoader = resolve;
          }
        )
    );
    const useSlot = createDeferredSlot(loader);

    function Harness({ label }: { label: string }) {
      const { Component, retry } = useSlot();
      return (
        <CheckoutDeferredChunkBoundary
          errorTitle="Load failed"
          onRetry={retry}
          loadingFallback={<span>Loading slot…</span>}
        >
          <Component label={label} />
        </CheckoutDeferredChunkBoundary>
      );
    }

    const view = render(<Harness label="First" />);
    expect(screen.getByText('Loading slot…')).toBeInTheDocument();

    resolveLoader(function Panel({ label }: { label: string }) {
      useEffect(() => {
        mountCount();
      }, []);
      return <button type="button">{label}</button>;
    });

    expect(
      await screen.findByRole('button', { name: 'First' })
    ).toBeInTheDocument();
    view.rerender(<Harness label="Updated" />);
    expect(
      screen.getByRole('button', { name: 'Updated' })
    ).toBeInTheDocument();
    expect(mountCount).toHaveBeenCalledOnce();
    view.unmount();

    // Next mount renders synchronously without hitting loading fallback or loader again.
    render(<Harness label="Reused" />);
    expect(screen.queryByText('Loading slot…')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reused' })).toBeInTheDocument();
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('isolates chunk failures per mount and clears them via retry or unmount+remount', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      let attempt = 0;
      const useSlot = createDeferredSlot(async () => {
        attempt += 1;
        if (attempt === 1) throw new Error('Network failed');
        return () => <button type="button">Recovered slot</button>;
      });

      function Harness() {
        const { Component, retry } = useSlot();
        return (
          <CheckoutDeferredChunkBoundary
            errorTitle="Slot failed"
            onRetry={retry}
            loadingFallback={<span>Loading…</span>}
          >
            <Component />
          </CheckoutDeferredChunkBoundary>
        );
      }

      const first = render(<Harness />);
      expect(await screen.findByRole('alert')).toHaveTextContent('Slot failed');
      first.unmount();

      // Fresh mount after earlier rejection tries loader cleanly instead of replaying stale failure.
      render(<Harness />);
      expect(
        await screen.findByRole('button', { name: 'Recovered slot' })
      ).toBeInTheDocument();
      expect(attempt).toBe(2);
    } finally {
      consoleError.mockRestore();
    }
  });

  it('triggers a fresh load when retry is called after a chunk failure', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      let shouldFail = true;
      const useSlot = createDeferredSlot(async () => {
        if (shouldFail) throw new Error('Offline');
        return () => <button type="button">Retried slot</button>;
      });

      function Harness() {
        const { Component, retry } = useSlot();
        return (
          <CheckoutDeferredChunkBoundary
            errorTitle="Retryable slot"
            onRetry={retry}
            loadingFallback={<span>Loading…</span>}
          >
            <Component />
          </CheckoutDeferredChunkBoundary>
        );
      }

      render(<Harness />);
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Retryable slot'
      );

      shouldFail = false;
      await act(async () => {
        screen.getByRole('button', { name: 'Try again' }).click();
      });
      expect(
        await screen.findByRole('button', { name: 'Retried slot' })
      ).toBeInTheDocument();
    } finally {
      consoleError.mockRestore();
    }
  });
});
