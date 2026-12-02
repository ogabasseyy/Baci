import { render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { DeliveryAddressFields } from './DeliveryAddressFields';

const savedAddress = {
  id: 1,
  label: 'Home',
  address: '10 Test Street',
  phone: '+2348123456789',
  isDefault: true,
};

function createProps(
  overrides: Partial<ComponentProps<typeof DeliveryAddressFields>> = {}
): ComponentProps<typeof DeliveryAddressFields> {
  return {
    signedIn: false,
    addresses: [],
    isNewAddressMode: true,
    selectedAddressId: null,
    newAddressStreet: '',
    newAddressCity: 'Ikeja',
    newAddressState: 'Lagos',
    merchantCountry: 'NG',
    addressReady: false,
    onToggleAddressMode: vi.fn(),
    onSelectAddress: vi.fn(),
    onStreetChange: vi.fn(),
    onCityChange: vi.fn(),
    onStateChange: vi.fn(),
    onSelectPlace: vi.fn(),
    ...overrides,
  };
}

describe('DeliveryAddressFields form attributes', () => {
  it('wires id and name attributes across delivery address inputs', () => {
    render(<DeliveryAddressFields {...createProps()} />);

    const street = screen.getByLabelText('Delivery Address');
    const city = screen.getByLabelText('City / Town');
    const state = screen.getByLabelText('State');

    expect(street).toHaveAttribute('id', 'checkout-delivery-address');
    expect(street).toHaveAttribute('name', 'deliveryAddress');
    expect(city).toHaveAttribute('id', 'checkout-delivery-city');
    expect(city).toHaveAttribute('name', 'deliveryCity');
    expect(state).toHaveAttribute('id', 'checkout-delivery-state');
    expect(state).toHaveAttribute('name', 'deliveryState');
  });

  it('wires id and htmlFor on saved address radio options', () => {
    render(
      <DeliveryAddressFields
        {...createProps({
          signedIn: true,
          addresses: [savedAddress],
          isNewAddressMode: false,
        })}
      />
    );

    const radio = screen.getByRole('radio', {
      name: /home.*10 test street/i,
    });
    expect(radio).toHaveAttribute('id', 'checkout-saved-address-1');
    expect(radio).toHaveAttribute('name', 'address');
  });
});
