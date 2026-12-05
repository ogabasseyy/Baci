import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ShipmentFlowGiglAddress } from './ShipmentFlowGiglAddress';

vi.mock('@/hooks/useTheme', () => ({ useTheme: () => ({ colors: {} }) }));
vi.mock('./CheckoutRecoveryAddressInput', () => ({
  CheckoutRecoveryAddressInput: () => null,
}));

it('offers to move saved street text only when staff can edit the selected destination', () => {
  const onPlaceSelect = vi.fn();
  const props = {
    addressDraft: { city: 'Plot 14 Rumuola', state: 'Rivers' },
    loading: false,
    missingFields: ['address' as const],
    onAddressFieldChange: vi.fn(),
    onEditAddress: vi.fn(),
    onPlaceSelect,
    onRetryQuote: vi.fn(),
  };
  const label = 'Move street address and enter city';
  const { rerender } = render(
    <ShipmentFlowGiglAddress {...props} selected={false} />
  );
  expect(screen.queryByRole('button', { name: label })).toBeNull();

  rerender(<ShipmentFlowGiglAddress {...props} selected />);
  fireEvent.click(screen.getByRole('button', { name: label }));
  expect(onPlaceSelect).toHaveBeenCalledWith({
    address: 'Plot 14 Rumuola',
    city: '',
    state: 'Rivers',
  });
});
