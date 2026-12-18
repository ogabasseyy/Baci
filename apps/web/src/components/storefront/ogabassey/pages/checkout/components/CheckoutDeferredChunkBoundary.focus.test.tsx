import { fireEvent, render, screen } from '@testing-library/react';
import { lazy, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CheckoutDeferredChunkBoundary } from './CheckoutDeferredChunkBoundary';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('CheckoutDeferredChunkBoundary modal focus transitions', () => {
  it('preserves Try again focus and opener restoration across loading-to-rejection transition', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { CheckoutDeferredModalLoadingFallback } = await import(
      './CheckoutDeferredModalLoadingFallback'
    );
    let rejectChunk!: (err: Error) => void;

    function AsyncFailFixture() {
      const [open, setOpen] = useState(false);
      const [LazyChild] = useState(() =>
        lazy(
          () =>
            new Promise<{ default: () => null }>((_resolve, reject) => {
              rejectChunk = reject;
            })
        )
      );

      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Open async payment
          </button>
          {open ? (
            <CheckoutDeferredChunkBoundary
              modal
              manageResolvedFocus
              errorTitle="Async load failed"
              onDismiss={() => setOpen(false)}
              onRetry={vi.fn()}
              loadingFallback={
                <CheckoutDeferredModalLoadingFallback
                  label="Loading…"
                  onDismiss={() => setOpen(false)}
                />
              }
            >
              <LazyChild />
            </CheckoutDeferredChunkBoundary>
          ) : null}
        </>
      );
    }

    render(<AsyncFailFixture />);
    const trigger = screen.getByRole('button', { name: 'Open async payment' });
    trigger.focus();
    fireEvent.click(trigger);

    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    rejectChunk(new Error('Network aborted'));

    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect(retry).toHaveFocus();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(trigger).toHaveFocus();
  });

  it('restores opener focus when a modal resolves from loading and then unmounts on close', async () => {
    const { CheckoutDeferredModalLoadingFallback } = await import(
      './CheckoutDeferredModalLoadingFallback'
    );
    let resolveChunk!: (mod: { default: () => React.JSX.Element }) => void;

    function AsyncSuccessFixture() {
      const [open, setOpen] = useState(false);
      const [LazyModal] = useState(() =>
        lazy(
          () =>
            new Promise<{ default: () => React.JSX.Element }>((resolve) => {
              resolveChunk = resolve;
            })
        )
      );

      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Open crypto payment
          </button>
          {open ? (
            <CheckoutDeferredChunkBoundary
              modal
              manageResolvedFocus
              errorTitle="Async load failed"
              onDismiss={() => setOpen(false)}
              onRetry={vi.fn()}
              loadingFallback={
                <CheckoutDeferredModalLoadingFallback
                  label="Loading…"
                  onDismiss={() => setOpen(false)}
                />
              }
            >
              <LazyModal />
            </CheckoutDeferredChunkBoundary>
          ) : null}
        </>
      );
    }

    render(<AsyncSuccessFixture />);
    const trigger = screen.getByRole('button', {
      name: 'Open crypto payment',
    });
    trigger.focus();
    fireEvent.click(trigger);

    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    resolveChunk({ default: () => <button type="button">Done</button> });

    expect(await screen.findByRole('button', { name: 'Done' })).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(trigger).toHaveFocus();
  });

  it('restores original opener focus if retry stalls and fallback loading is canceled', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { CheckoutDeferredModalLoadingFallback } = await import(
      './CheckoutDeferredModalLoadingFallback'
    );
    let rejectFirstAttempt!: (err: Error) => void;

    function RetryCancelFixture() {
      const [open, setOpen] = useState(false);
      const [LazyModal, setLazyModal] = useState(() =>
        lazy(
          () =>
            new Promise<{ default: () => React.JSX.Element }>((_r, reject) => {
              rejectFirstAttempt = reject;
            })
        )
      );

      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Open stalled modal
          </button>
          {open ? (
            <CheckoutDeferredChunkBoundary
              modal
              manageResolvedFocus
              errorTitle="Load failed"
              onDismiss={() => setOpen(false)}
              onRetry={() => {
                setLazyModal(() =>
                  lazy(() => new Promise<{ default: () => React.JSX.Element }>(() => {}))
                );
              }}
              loadingFallback={
                <CheckoutDeferredModalLoadingFallback
                  label="Loading…"
                  onDismiss={() => setOpen(false)}
                />
              }
            >
              <LazyModal />
            </CheckoutDeferredChunkBoundary>
          ) : null}
        </>
      );
    }

    render(<RetryCancelFixture />);
    const trigger = screen.getByRole('button', { name: 'Open stalled modal' });
    trigger.focus();
    fireEvent.click(trigger);

    rejectFirstAttempt(new Error('Network down'));
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));

    const cancel = await screen.findByRole('button', { name: 'Cancel' });
    expect(cancel).toHaveFocus();
    fireEvent.click(cancel);
    expect(trigger).toHaveFocus();
  });

  it('restores opener focus after cold-loading a self-managed dialog and closing it', async () => {
    const { CheckoutDeferredModalLoadingFallback } = await import(
      './CheckoutDeferredModalLoadingFallback'
    );
    let resolveChunk!: (mod: {
      default: (props: { onClose: () => void }) => React.JSX.Element;
    }) => void;

    function SelfManagedFixture() {
      const [open, setOpen] = useState(false);
      const [LazyDialog] = useState(() =>
        lazy(
          () =>
            new Promise<{
              default: (props: { onClose: () => void }) => React.JSX.Element;
            }>((resolve) => {
              resolveChunk = resolve;
            })
        )
      );

      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Open auth modal
          </button>
          {open ? (
            <CheckoutDeferredChunkBoundary
              modal
              errorTitle="Auth failed"
              onDismiss={() => setOpen(false)}
              onRetry={vi.fn()}
              loadingFallback={
                <CheckoutDeferredModalLoadingFallback
                  label="Loading…"
                  onDismiss={() => setOpen(false)}
                />
              }
            >
              <LazyDialog onClose={() => setOpen(false)} />
            </CheckoutDeferredChunkBoundary>
          ) : null}
        </>
      );
    }

    render(<SelfManagedFixture />);
    const trigger = screen.getByRole('button', { name: 'Open auth modal' });
    trigger.focus();
    fireEvent.click(trigger);

    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    resolveChunk({
      default: ({ onClose }) => (
        <div role="dialog" aria-label="Sign in">
          <button type="button" onClick={onClose}>
            Close self-managed
          </button>
        </div>
      ),
    });

    const closeBtn = await screen.findByRole('button', {
      name: 'Close self-managed',
    });
    closeBtn.focus();
    expect(closeBtn).toHaveFocus();

    fireEvent.click(closeBtn);
    expect(trigger).toHaveFocus();
  });
});
