import { fireEvent, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { CheckoutDeferredModalLoadingFallback } from './CheckoutDeferredModalLoadingFallback';

describe('bugfix: block checkout while a deferred dialog chunk loads', () => {
  it('renders a modal-shaped blocking fallback instead of an inline status', () => {
    render(<CheckoutDeferredModalLoadingFallback />);

    const dialog = screen.getByRole('dialog', {
      name: 'Loading checkout dialog',
    });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAttribute('aria-busy', 'true');
    expect(dialog.className).toContain('fixed');
    expect(dialog.className).toContain('inset-0');
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Loading dialog…');
    expect(status.className).toContain('bg-[var(--store-background');
    expect(status.className).toContain('text-[var(--store-background-text');
  });

  it('traps focus on Cancel and dismisses on Escape when onDismiss is provided', () => {
    const onDismiss = vi.fn();
    render(
      <CheckoutDeferredModalLoadingFallback
        label="Loading bank transfer details…"
        onDismiss={onDismiss}
      />
    );

    const cancelButton = screen.getByRole('button', { name: 'Cancel' });
    expect(cancelButton).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Tab' });
    expect(cancelButton).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it('does not steal focus back to opener on Suspense unmount without dismiss', () => {
    const outside = document.createElement('button');
    const recovery = document.createElement('button');
    document.body.append(outside, recovery);
    outside.focus();

    const { unmount } = render(
      <CheckoutDeferredModalLoadingFallback
        label="Loading…"
        onDismiss={vi.fn()}
      />
    );
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();

    recovery.focus();
    unmount();
    expect(recovery).toHaveFocus();

    outside.remove();
    recovery.remove();
  });

  it('restores focus to the original opener even under StrictMode effect replay', () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    const onDismiss = vi.fn();

    render(
      <StrictMode>
        <CheckoutDeferredModalLoadingFallback
          label="Loading…"
          onDismiss={onDismiss}
        />
      </StrictMode>
    );

    const cancel = screen.getByRole('button', { name: 'Cancel' });
    expect(cancel).toHaveFocus();
    fireEvent.click(cancel);
    expect(onDismiss).toHaveBeenCalledOnce();
    expect(opener).toHaveFocus();

    opener.remove();
  });
});
