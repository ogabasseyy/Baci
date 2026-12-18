import { fireEvent, render, screen } from '@testing-library/react';
import { createRef, lazy, Suspense, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { CheckoutDeferredModalFocusHost } from './CheckoutDeferredModalFocusHost';
import { CheckoutDeferredModalLoadingFallback } from './CheckoutDeferredModalLoadingFallback';

describe('CheckoutDeferredModalFocusHost', () => {
  it('claims focus, traps Tab/Shift+Tab, and handles Escape after Suspense loading resolves', async () => {
    const onDismiss = vi.fn();
    let resolveModal!: (mod: { default: () => React.JSX.Element }) => void;

    function AsyncModalHarness() {
      const [LazyDialog] = useState(() =>
        lazy(
          () =>
            new Promise<{ default: () => React.JSX.Element }>((resolve) => {
              resolveModal = resolve;
            })
        )
      );
      return (
        <div>
          <button type="button">Checkout submit</button>
          <Suspense
            fallback={
              <CheckoutDeferredModalLoadingFallback
                label="Loading…"
                onDismiss={onDismiss}
              />
            }
          >
            <CheckoutDeferredModalFocusHost onDismiss={onDismiss}>
              <LazyDialog />
            </CheckoutDeferredModalFocusHost>
          </Suspense>
        </div>
      );
    }

    render(<AsyncModalHarness />);
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();

    resolveModal({
      default: () => (
        <div>
          <button type="button">Verify Transfer</button>
          <button type="button">Close Modal</button>
        </div>
      ),
    });

    const verify = await screen.findByRole('button', {
      name: 'Verify Transfer',
    });
    const close = screen.getByRole('button', { name: 'Close Modal' });
    expect(verify).toHaveFocus();

    close.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(verify).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(close).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it('restores opener focus when a standalone resolved modal unmounts', () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();

    const { unmount } = render(
      <CheckoutDeferredModalFocusHost onDismiss={vi.fn()}>
        <button type="button">Close Modal</button>
      </CheckoutDeferredModalFocusHost>
    );

    expect(screen.getByRole('button', { name: 'Close Modal' })).toHaveFocus();
    unmount();
    expect(opener).toHaveFocus();
    opener.remove();
  });

  it('restores localOpenerRef when the supplied shared openerRef is disconnected', () => {
    const staleOpener = document.createElement('button');
    const localOpener = document.createElement('button');
    document.body.append(localOpener);
    localOpener.focus();
    const openerRef = createRef<HTMLElement | null>();
    openerRef.current = staleOpener;

    const { unmount } = render(
      <CheckoutDeferredModalFocusHost onDismiss={vi.fn()} openerRef={openerRef}>
        <button type="button">Close Modal</button>
      </CheckoutDeferredModalFocusHost>
    );

    expect(screen.getByRole('button', { name: 'Close Modal' })).toHaveFocus();
    unmount();
    expect(localOpener).toHaveFocus();
    localOpener.remove();
  });
});
