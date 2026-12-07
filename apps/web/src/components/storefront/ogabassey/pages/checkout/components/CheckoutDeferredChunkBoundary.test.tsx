import { fireEvent, render, screen } from '@testing-library/react';
import { lazy, useEffect, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CheckoutDeferredChunkBoundary } from './CheckoutDeferredChunkBoundary';
import { createDeferredSlot } from './create-deferred-slot';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('CheckoutDeferredChunkBoundary', () => {
  it('captures opener focus before retry focus, restores it on dismiss, and recovers on retry', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let shouldFail = true;

    function ModalFixture() {
      const [open, setOpen] = useState(false);
      const [LazyChild, setLazyChild] = useState(() =>
        lazy(async () => {
          if (shouldFail) throw new Error('ChunkLoadError');
          return {
            default: () => <button type="button">Loaded payment modal</button>,
          };
        })
      );

      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Open payment
          </button>
          {open ? (
            <CheckoutDeferredChunkBoundary
              modal
              manageResolvedFocus
              errorTitle="Unable to load crypto payment details"
              onDismiss={() => setOpen(false)}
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
          ) : null}
        </>
      );
    }

    render(<ModalFixture />);
    const trigger = screen.getByRole('button', { name: 'Open payment' });
    trigger.focus();
    fireEvent.click(trigger);

    expect(
      await screen.findByRole('dialog', {
        name: 'Unable to load crypto payment details',
      })
    ).toBeInTheDocument();
    const retryBtn = screen.getByRole('button', { name: 'Try again' });
    const closeBtn = screen.getByRole('button', { name: 'Close' });
    expect(retryBtn).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Tab' });
    closeBtn.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(retryBtn).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(closeBtn).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(trigger).toHaveFocus();

    fireEvent.click(trigger);
    expect(
      await screen.findByRole('button', { name: 'Try again' })
    ).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    const loadedModal = await screen.findByRole('button', {
      name: 'Loaded payment modal',
    });
    expect(loadedModal).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(trigger).toHaveFocus();
  });

  it('keeps component identity stable during a resolved mount and unpoisoned across mounts', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let shouldFail = true;
    const mountCount = vi.fn();

    const useSlot = createDeferredSlot<{ label: string }>(async () => {
      if (shouldFail) throw new Error('Network down');
      return function LoadedPanel({ label }: { label: string }) {
        useEffect(() => {
          mountCount();
        }, []);
        return <button type="button">{label}</button>;
      };
    });

    function SlotHarness({ label }: { label: string }) {
      const { Component, retry } = useSlot();
      return (
        <CheckoutDeferredChunkBoundary
          errorTitle="Unable to load payment options"
          onRetry={retry}
          loadingFallback={<span>Loading…</span>}
        >
          <Component label={label} />
        </CheckoutDeferredChunkBoundary>
      );
    }

    const first = render(<SlotHarness label="Initial" />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Unable to load payment options'
    );
    first.unmount();

    shouldFail = false;
    const second = render(<SlotHarness label="Step A" />);
    expect(
      await screen.findByRole('button', { name: 'Step A' })
    ).toBeInTheDocument();
    second.rerender(<SlotHarness label="Step B" />);
    expect(screen.getByRole('button', { name: 'Step B' })).toBeInTheDocument();
    expect(mountCount).toHaveBeenCalledOnce();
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
    resolveChunk({
      default: () => <button type="button">Done</button>,
    });

    const done = await screen.findByRole('button', { name: 'Done' });
    expect(done).toHaveFocus();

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
    const retry = await screen.findByRole('button', { name: 'Try again' });
    fireEvent.click(retry);

    const cancel = await screen.findByRole('button', { name: 'Cancel' });
    expect(cancel).toHaveFocus();
    fireEvent.click(cancel);
    expect(trigger).toHaveFocus();
  });
});
