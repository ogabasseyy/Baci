import { describe, expect, it } from 'vitest';
import { applyCustomerDeliveryAddressUpdate } from './apply-customer-delivery-address-update';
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

  it('clears saved recipient details when postalCode or coordinates change', () => {
    const postalChanged = applyCustomerDeliveryAddressUpdate(
      { ...savedCustomer, postalCode: '100001' },
      (prev) => ({
        ...prev,
        postalCode: '900001',
      })
    );
    expect(postalChanged.deliveryName).toBeUndefined();
    expect(postalChanged.deliveryPhone).toBeUndefined();

    const pinChanged = applyCustomerDeliveryAddressUpdate(
      { ...savedCustomer, latitude: 6.6, longitude: 3.35 },
      (prev) => ({
        ...prev,
        latitude: 6.45,
        longitude: 3.4,
      })
    );
    expect(pinChanged.deliveryName).toBeUndefined();
    expect(pinChanged.deliveryPhone).toBeUndefined();

    const countryChanged = applyCustomerDeliveryAddressUpdate(
      savedCustomer,
      (prev) => ({
        ...prev,
        country: 'Ghana',
      })
    );
    expect(countryChanged.deliveryName).toBeUndefined();
    expect(countryChanged.deliveryPhone).toBeUndefined();
  });
});
