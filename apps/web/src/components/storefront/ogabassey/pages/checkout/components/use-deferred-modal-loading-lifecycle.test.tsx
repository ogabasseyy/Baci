import { fireEvent, render, screen } from '@testing-library/react';
import { createRef, useState } from 'react';
import { describe, expect, it } from 'vitest';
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
});
