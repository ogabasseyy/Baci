import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DeferredChunkErrorBoundary } from './DeferredChunkErrorBoundary';

afterEach(() => {
  vi.restoreAllMocks();
});

function Thrower({ shouldThrow }: { shouldThrow: boolean }) {
  if (shouldThrow) throw new Error('Chunk boom');
  return <button type="button">Recovered content</button>;
}

describe('DeferredChunkErrorBoundary', () => {
  it('renders recovery dialog, restores focus on dismiss, and recovers on retry', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});

    function Harness() {
      const [open, setOpen] = useState(false);
      const [shouldThrow, setShouldThrow] = useState(true);

      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Launch
          </button>
          {open ? (
            <DeferredChunkErrorBoundary
              modal
              errorTitle="Deferred load failed"
              onDismiss={() => setOpen(false)}
              onRetry={() => setShouldThrow(false)}
            >
              <Thrower shouldThrow={shouldThrow} />
            </DeferredChunkErrorBoundary>
          ) : null}
        </>
      );
    }

    render(<Harness />);
    const trigger = screen.getByRole('button', { name: 'Launch' });
    trigger.focus();
    fireEvent.click(trigger);

    const retry = screen.getByRole('button', { name: 'Try again' });
    expect(retry).toHaveFocus();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(trigger).toHaveFocus();

    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(
      screen.getByRole('button', { name: 'Recovered content' })
    ).toBeInTheDocument();
  });

  it('preserves the original connected opener across failed retries before dismissing', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});

    function RetryFailHarness() {
      const [open, setOpen] = useState(false);
      const [attempt, setAttempt] = useState(1);

      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Launch
          </button>
          {open ? (
            <DeferredChunkErrorBoundary
              modal
              errorTitle={`Failed attempt ${attempt}`}
              onDismiss={() => setOpen(false)}
              onRetry={() => setAttempt((prev) => prev + 1)}
            >
              <Thrower shouldThrow={true} />
            </DeferredChunkErrorBoundary>
          ) : null}
        </>
      );
    }

    render(<RetryFailHarness />);
    const trigger = screen.getByRole('button', { name: 'Launch' });
    trigger.focus();
    fireEvent.click(trigger);

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(
      screen.getByRole('dialog', { name: 'Failed attempt 2' })
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(trigger).toHaveFocus();
  });
});
