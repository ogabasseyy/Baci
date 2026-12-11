import { act, fireEvent, render, screen } from '@testing-library/react';
import { createRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ModalOpenerFocusContext } from './modal-opener-focus-context';
import { useDeferredModalLoadingLifecycle } from './use-deferred-modal-loading-lifecycle';

function LifecycleHarness({ onDismiss }: { onDismiss?: () => void }) {
  const { cancelButtonRef, dialogRef, handleDismiss } =
    useDeferredModalLoadingLifecycle(onDismiss);
  return (
    <div ref={dialogRef} tabIndex={-1} role="dialog" aria-label="Loading">
      {handleDismiss ? (
        <button ref={cancelButtonRef} type="button" onClick={handleDismiss}>
          Cancel
        </button>
      ) : null}
    </div>
  );
}

describe('useDeferredModalLoadingLifecycle', () => {
  it('captures the opener into sharedOpenerRef and restores connected fallback on dismiss', () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    const sharedOpenerRef = createRef<HTMLElement | null>();

    function Container() {
      const [open, setOpen] = useState(true);
      return (
        <ModalOpenerFocusContext value={sharedOpenerRef}>
          {open ? <LifecycleHarness onDismiss={() => setOpen(false)} /> : null}
        </ModalOpenerFocusContext>
      );
    }

    render(<Container />);
    expect(sharedOpenerRef.current).toBe(opener);
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();

    sharedOpenerRef.current = document.createElement('button');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(opener).toHaveFocus();

    opener.remove();
  });

  it('restores opener focus when parent unmounts the loading fallback asynchronously after dismiss', () => {
    vi.useFakeTimers();
    try {
      const opener = document.createElement('button');
      document.body.append(opener);
      opener.focus();

      function DelayedDismissContainer() {
        const [open, setOpen] = useState(true);
        const handleDismiss = () => {
          window.setTimeout(() => setOpen(false), 10);
        };
        return open ? <LifecycleHarness onDismiss={handleDismiss} /> : null;
      }

      render(<DelayedDismissContainer />);
      expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();

      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      act(() => {
        vi.advanceTimersByTime(10);
      });
      expect(opener).toHaveFocus();

      opener.remove();
    } finally {
      vi.useRealTimers();
    }
  });
});
