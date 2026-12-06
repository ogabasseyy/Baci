import { describe, expect, it } from 'vitest';
import type { SelectableCustomer } from '@/components/orders/new-order.types';
import { resolveNewOrderCustomerAddress } from './resolve-new-order-customer-address';

const profile = {
  id: 'customer-1',
  address: '',
  latitude: 6,
  longitude: 3,
} as SelectableCustomer;
const saved = { address: '14 Plot Road', city: 'Ikeja', state: 'Lagos' };

describe('resolveNewOrderCustomerAddress', () => {
  it('skips incomplete defaults and drops an unrelated profile pin', () => {
    expect(
      resolveNewOrderCustomerAddress({
        ...profile,
        saved_addresses: [{ address: 'Incomplete', is_default: true }, saved],
      })
    ).toMatchObject({ ...saved, latitude: undefined, longitude: undefined });
  });

  it('keeps the profile when no saved address has usable locality', () => {
    const customer = {
      ...profile,
      saved_addresses: [{ address: 'Incomplete' }],
    };
    expect(resolveNewOrderCustomerAddress(customer)).toBe(customer);
  });

  it('preserves an international delivery address for a manual order', () => {
    const destination = {
      address: 'Example Road',
      city: 'London',
      state: 'Greater London',
      country_code: 'GB',
    };
    expect(
      resolveNewOrderCustomerAddress({
        ...profile,
        saved_addresses: [destination],
      })
    ).toMatchObject(destination);
  });

  it('keeps the profile and saved delivery phones separate', () => {
    const saved_addresses = [
      { ...saved, full_name: ' Delivery Contact ', phone: '08020000000' },
    ];
    expect(
      resolveNewOrderCustomerAddress({
        ...profile,
        phone: '08010000000',
        full_name: 'Buyer Name',
        saved_addresses,
      })
    ).toMatchObject({
      full_name: 'Buyer Name',
      phone: '08010000000',
      deliveryName: 'Delivery Contact',
      deliveryPhone: '08020000000',
    });
  });

  it('does not replace the address when saved-address fallback is off', () => {
    const customer = { ...profile, saved_addresses: [saved] };
    expect(resolveNewOrderCustomerAddress(customer, false)).toBe(customer);
  });
});
