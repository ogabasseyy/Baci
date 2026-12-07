import { fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { CheckoutModalRecoveryTrap } from './CheckoutModalRecoveryTrap';

function TrapHarness({
  onDismiss,
  empty = false,
}: {
  onDismiss?: () => void;
  empty?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  return (
    <div>
      <button type="button">Outside control</button>
      <div
        ref={containerRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Trap"
      >
        <CheckoutModalRecoveryTrap
          containerRef={containerRef}
          onDismiss={onDismiss}
        />
        {!empty ? (
          <>
            <button type="button">First</button>
            <button type="button">Last</button>
          </>
        ) : null}
      </div>
    </div>
  );
}

describe('CheckoutModalRecoveryTrap', () => {
  it('cycles Tab and Shift+Tab within the modal and dismisses on Escape', () => {
    const onDismiss = vi.fn();
    render(<TrapHarness onDismiss={onDismiss} />);

    const first = screen.getByRole('button', { name: 'First' });
    const last = screen.getByRole('button', { name: 'Last' });
    const outside = screen.getByRole('button', { name: 'Outside control' });

    last.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(first).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(last).toHaveFocus();

    outside.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(first).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it('prevents Tab escape and moves focus into the container when no focusable controls exist inside', () => {
    render(<TrapHarness empty />);
    const outside = screen.getByRole('button', { name: 'Outside control' });
    const dialog = screen.getByRole('dialog', { name: 'Trap' });
    outside.focus();
    const tabEvent = new KeyboardEvent('keydown', {
      key: 'Tab',
      cancelable: true,
    });
    document.dispatchEvent(tabEvent);
    expect(tabEvent.defaultPrevented).toBe(true);
    expect(dialog).toHaveFocus();
  });

  it('moves Shift+Tab from a focused modal container to the last focusable control', () => {
    render(<TrapHarness />);
    const dialog = screen.getByRole('dialog', { name: 'Trap' });
    const last = screen.getByRole('button', { name: 'Last' });

    dialog.focus();
    expect(dialog).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(last).toHaveFocus();
  });
});
