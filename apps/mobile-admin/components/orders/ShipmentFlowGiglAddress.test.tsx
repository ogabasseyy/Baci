import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ShipmentFlowGiglAddress } from './ShipmentFlowGiglAddress';

vi.mock('@/hooks/useTheme', () => ({ useTheme: () => ({ colors: {} }) }));
vi.mock('./CheckoutRecoveryAddressInput', () => ({
  CheckoutRecoveryAddressInput: () => null,
}));

it('lets staff correct the locality manually when a saved street is missing', () => {
  const onAddressFieldChange = vi.fn();
  const onPlaceSelect = vi.fn();
  render(
    <ShipmentFlowGiglAddress
      addressDraft={{ city: 'Example Road', state: 'Rivers' }}
      loading={false}
      missingFields={['address']}
      onAddressFieldChange={onAddressFieldChange}
      onPlaceSelect={onPlaceSelect}
      onRetryQuote={vi.fn()}
      selected
    />
  );
  const city = screen.getByLabelText('Shipping city') as HTMLInputElement;
  expect(city.value).toBe('Example Road');
  fireEvent.change(city, { target: { value: 'Port Harcourt' } });
  expect(onAddressFieldChange).toHaveBeenCalledWith('city', 'Port Harcourt');
  expect(onPlaceSelect).not.toHaveBeenCalled();
});
