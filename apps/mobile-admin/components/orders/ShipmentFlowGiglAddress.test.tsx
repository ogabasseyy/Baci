import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ShipmentFlowGiglAddress } from './ShipmentFlowGiglAddress';

vi.mock('@/hooks/useTheme', () => ({ useTheme: () => ({ colors: {} }) }));
vi.mock('./CheckoutRecoveryAddressInput', () => ({
  CheckoutRecoveryAddressInput: () => null,
}));

it.each([
  'Plot 14 Rumuola',
  'Rumuola Road',
])('lets staff explicitly move %s from city into the empty street field', (street) => {
  const onPlaceSelect = vi.fn();
  const props = {
    addressDraft: { city: street, state: 'Rivers' },
    loading: false,
    missingFields: ['address' as const],
    onAddressFieldChange: vi.fn(),
    onEditAddress: vi.fn(),
    onPlaceSelect,
    onRetryQuote: vi.fn(),
  };
  const label = 'Move text to street and enter city';
  const { rerender } = render(
    <ShipmentFlowGiglAddress {...props} selected={false} />
  );
  expect(screen.queryByRole('button', { name: label })).toBeNull();

  rerender(<ShipmentFlowGiglAddress {...props} selected />);
  fireEvent.click(screen.getByRole('button', { name: label }));
  expect(onPlaceSelect).toHaveBeenCalledWith({
    address: street,
    city: '',
    state: 'Rivers',
  });
});
