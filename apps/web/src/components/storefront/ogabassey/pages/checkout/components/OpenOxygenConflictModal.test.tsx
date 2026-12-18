import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { OpenOxygenConflictModal } from './OpenOxygenConflictModal';

const OPEN_ORDER = {
  orderId: '11111111-1111-4111-8111-111111111111',
  orderNumber: 'ORD-261207-00QR-5',
  total: 250000,
  currency: 'NGN',
  stage: null,
  canCancel: true,
};

describe('OpenOxygenConflictModal', () => {
  it('renders all three actions and emits the chosen conflict resolution', () => {
    const onChoose = vi.fn();
    render(
      <OpenOxygenConflictModal openOrder={OPEN_ORDER} onChoose={onChoose} />
    );

    expect(
      screen.getByText(/you already have an open oxygen order/i)
    ).toBeInTheDocument();
    expect(screen.getByText(/#ORD-261207-00QR-5/)).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: /resume existing order/i })
    );
    expect(onChoose).toHaveBeenCalledWith('resume');

    fireEvent.click(
      screen.getByRole('button', { name: /cancel previous & continue/i })
    );
    expect(onChoose).toHaveBeenCalledWith('cancel_and_continue');

    fireEvent.click(screen.getByRole('button', { name: /keep previous/i }));
    expect(onChoose).toHaveBeenCalledWith('keep');
  });

  it('hides Cancel Previous when canCancel is false', () => {
    render(
      <OpenOxygenConflictModal
        openOrder={{ ...OPEN_ORDER, canCancel: false }}
        onChoose={vi.fn()}
      />
    );

    expect(
      screen.queryByRole('button', { name: /cancel previous & continue/i })
    ).not.toBeInTheDocument();
  });
});

it('identifies the previously closed order and the remaining unpaid one separately', () => {
  render(
    <OpenOxygenConflictModal
      openOrder={{
        ...OPEN_ORDER,
        canCancel: false,
        previousOrderNumber: 'ORD-CLOSED',
      }}
      onChoose={vi.fn()}
    />
  );
  expect(screen.getByText(/ORD-CLOSED/)).toBeTruthy();
  expect(screen.queryByText(/or cancel it/i)).toBeNull();
});
