import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ShipmentFlowGiglAddress } from './ShipmentFlowGiglAddress';

vi.mock('@/hooks/useTheme', () => ({ useTheme: () => ({ colors: {} }) }));
vi.mock('./CheckoutRecoveryAddressInput', () => ({
  CheckoutRecoveryAddressInput: () => null,
}));
vi.mock('@/components/ui/CountryPickerModal', () => ({
  CountryPickerModal: ({
    visible,
    onSelect,
  }: {
    visible: boolean;
    onSelect: (country: { code: string; name: string }) => void;
  }) =>
    visible ? (
      <>
        <button
          type="button"
          onClick={() => onSelect({ code: 'GB', name: 'United Kingdom' })}
        >
          Select United Kingdom
        </button>
        <button
          type="button"
          onClick={() => onSelect({ code: 'NG', name: 'Nigeria' })}
        >
          Select Nigeria
        </button>
      </>
    ) : null,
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

it('lets staff pick a country during manual destination edits', () => {
  const onCountrySelect = vi.fn();
  render(
    <ShipmentFlowGiglAddress
      addressDraft={{ address: '10 Downing St', city: 'London' }}
      loading={false}
      missingFields={['city', 'state']}
      onAddressFieldChange={vi.fn()}
      onCountrySelect={onCountrySelect}
      onPlaceSelect={vi.fn()}
      onRetryQuote={vi.fn()}
      selected
    />
  );

  fireEvent.click(
    screen.getByRole('button', { name: 'Shipping country, Nigeria' })
  );
  fireEvent.click(screen.getByText('Select United Kingdom'));
  expect(onCountrySelect).toHaveBeenCalledWith({
    code: 'GB',
    name: 'United Kingdom',
  });
});

it('renders a Postal code input for manual international edits', () => {
  const onAddressFieldChange = vi.fn();
  render(
    <ShipmentFlowGiglAddress
      addressDraft={{
        address: '10 Downing St',
        city: 'London',
        state: 'Greater London',
        country: 'United Kingdom',
        countryCode: 'GB',
        postalCode: 'SW1A 1AA',
      }}
      loading={false}
      missingFields={['city', 'state']}
      onAddressFieldChange={onAddressFieldChange}
      onCountrySelect={vi.fn()}
      onPlaceSelect={vi.fn()}
      onRetryQuote={vi.fn()}
      selected
    />
  );

  const postalInput = screen.getByLabelText('Postal code') as HTMLInputElement;
  expect(postalInput.value).toBe('SW1A 1AA');
  fireEvent.change(postalInput, { target: { value: 'SW1A 2AA' } });
  expect(onAddressFieldChange).toHaveBeenCalledWith('postalCode', 'SW1A 2AA');
});

it('keeps the Postal code input visible during an edit session after clearing a domestic postcode', () => {
  const { rerender } = render(
    <ShipmentFlowGiglAddress
      addressDraft={{
        address: '1 Allen',
        city: 'Ikeja',
        state: 'Lagos',
        country: 'Nigeria',
        countryCode: 'NG',
        postalCode: '100001',
      }}
      loading={false}
      missingFields={['city', 'state']}
      onAddressFieldChange={vi.fn()}
      onCountrySelect={vi.fn()}
      onPlaceSelect={vi.fn()}
      onRetryQuote={vi.fn()}
      selected
    />
  );

  expect(screen.getByLabelText('Postal code')).toBeTruthy();

  rerender(
    <ShipmentFlowGiglAddress
      addressDraft={{
        address: '1 Allen',
        city: 'Ikeja',
        state: 'Lagos',
        country: 'Nigeria',
        countryCode: 'NG',
        postalCode: '',
      }}
      loading={false}
      missingFields={['city', 'state']}
      onAddressFieldChange={vi.fn()}
      onCountrySelect={vi.fn()}
      onPlaceSelect={vi.fn()}
      onRetryQuote={vi.fn()}
      selected
    />
  );

  expect(screen.getByLabelText('Postal code')).toBeTruthy();
});

it('resets the postal field latch when switching from a foreign country to Nigeria', () => {
  const onCountrySelect = vi.fn();
  const { rerender } = render(
    <ShipmentFlowGiglAddress
      addressDraft={{
        address: '10 Downing St',
        city: 'London',
        state: 'Greater London',
        country: 'United Kingdom',
        countryCode: 'GB',
        postalCode: 'SW1A 1AA',
      }}
      loading={false}
      missingFields={['city', 'state']}
      onAddressFieldChange={vi.fn()}
      onCountrySelect={onCountrySelect}
      onPlaceSelect={vi.fn()}
      onRetryQuote={vi.fn()}
      selected
    />
  );

  expect(screen.getByLabelText('Postal code')).toBeTruthy();

  fireEvent.click(
    screen.getByRole('button', { name: 'Shipping country, United Kingdom' })
  );
  fireEvent.click(screen.getByText('Select Nigeria'));
  expect(onCountrySelect).toHaveBeenCalledWith({ code: 'NG', name: 'Nigeria' });

  rerender(
    <ShipmentFlowGiglAddress
      addressDraft={{
        address: '10 Downing St',
        city: 'London',
        state: 'Greater London',
        country: 'Nigeria',
        countryCode: 'NG',
      }}
      loading={false}
      missingFields={['city', 'state']}
      onAddressFieldChange={vi.fn()}
      onCountrySelect={onCountrySelect}
      onPlaceSelect={vi.fn()}
      onRetryQuote={vi.fn()}
      selected
    />
  );

  expect(screen.queryByLabelText('Postal code')).toBeNull();
});
