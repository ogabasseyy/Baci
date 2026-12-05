import { describe, expect, it } from 'vitest';
import { applyCustomerDeliveryAddressUpdate } from './NewOrderCustomerDeliveryAddress';
import type { CustomerInfo } from './new-order.types';

const savedCustomer: CustomerInfo = {
  id: 'customer-1',
  name: 'Buyer Name',
  email: 'buyer@example.test',
  phone: '08030000000',
  deliveryName: 'Saved Recipient',
  deliveryPhone: '08099999999',
  address: '1 Allen Avenue',
  city: 'Ikeja',
  state: 'Lagos',
  country: 'Nigeria',
  countryCode: 'NG',
};

describe('applyCustomerDeliveryAddressUpdate', () => {
  it('clears saved recipient details when city or state changes', () => {
    const cityChanged = applyCustomerDeliveryAddressUpdate(
      savedCustomer,
      (prev) => ({
        ...prev,
        city: 'Yaba',
      })
    );
    expect(cityChanged.deliveryName).toBeUndefined();
    expect(cityChanged.deliveryPhone).toBeUndefined();

    const stateChanged = applyCustomerDeliveryAddressUpdate(
      savedCustomer,
      (prev) => ({
        ...prev,
        state: 'Ogun',
      })
    );
    expect(stateChanged.deliveryName).toBeUndefined();
    expect(stateChanged.deliveryPhone).toBeUndefined();
  });

  it('retains saved recipient details for formatting-only destination edits', () => {
    const formatted = applyCustomerDeliveryAddressUpdate(
      savedCustomer,
      (prev) => ({
        ...prev,
        address: '1 Allen Avenue,',
        city: ' ikeja ',
        state: ' lagos ',
        countryCode: 'ng',
      })
    );
    expect(formatted.deliveryName).toBe('Saved Recipient');
    expect(formatted.deliveryPhone).toBe('08099999999');
  });
});
