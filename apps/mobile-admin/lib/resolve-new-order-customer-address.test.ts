import { describe, expect, it, vi } from 'vitest';
import type { SelectableCustomer } from '@/components/orders/new-order.types';
import { fetchCustomerSavedAddresses } from '@/hooks/customers-data';
import {
  loadNewOrderSavedDeliveryAddress,
  resolveNewOrderCustomerAddress,
} from './resolve-new-order-customer-address';

vi.mock('@/hooks/customers-data', () => ({
  fetchCustomerSavedAddresses: vi.fn(),
}));

const profile = {
  id: 'customer-1',
  address: '',
  latitude: 6,
  longitude: 3,
} as SelectableCustomer;
const saved = { address: '14 Plot Road', city: 'Ikeja', state: 'Lagos' };

describe('saved delivery address for a manual order', () => {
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

  it('loads the selected customer only and reports a failed lookup', async () => {
    vi.mocked(fetchCustomerSavedAddresses)
      .mockResolvedValueOnce([{ ...saved, phone: '(0802) 0000000' }])
      .mockRejectedValueOnce(new Error('Unavailable'));

    await expect(
      loadNewOrderSavedDeliveryAddress('merchant-1', profile)
    ).resolves.toMatchObject({ ...saved, phone: '(0802) 0000000' });
    expect(fetchCustomerSavedAddresses).toHaveBeenCalledWith(
      'merchant-1',
      'customer-1'
    );
    await expect(
      loadNewOrderSavedDeliveryAddress('merchant-1', profile)
    ).rejects.toThrow('Unavailable');
  });

  it('preserves a profile phone and uses the saved phone when it is missing', () => {
    const saved_addresses = [{ ...saved, phone: '08020000000' }];
    expect(
      resolveNewOrderCustomerAddress({ ...profile, saved_addresses }).phone
    ).toBe('08020000000');
    expect(
      resolveNewOrderCustomerAddress({
        ...profile,
        phone: '08010000000',
        saved_addresses,
      }).phone
    ).toBe('08010000000');
  });
});
