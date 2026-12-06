import { describe, expect, it } from 'vitest';
import type { SelectableCustomer } from '@/components/orders/new-order.types';
import { buildNewOrderCustomerInfo } from './build-new-order-customer-info';

const baseCustomer = {
  id: 'customer-1',
  email: 'ada@example.com',
  full_name: 'Ada Buyer',
  phone: '08010000000',
  address: '14 Plot Road',
  city: 'Ikeja',
  state: 'Lagos',
  country: 'Nigeria',
  country_code: 'NG',
  zip_code: '100001',
  latitude: 6.6,
  longitude: 3.35,
  deliveryName: 'Delivery Contact',
  deliveryPhone: '08020000000',
} as SelectableCustomer & { deliveryName?: string; deliveryPhone?: string };

describe('buildNewOrderCustomerInfo', () => {
  it('merges profile contact and pin when entered destination matches the profile', () => {
    expect(
      buildNewOrderCustomerInfo(baseCustomer, {
        address: '14 Plot Road',
        city: 'Ikeja,',
        state: 'Lagos,',
        country: '',
        countryCode: '',
        postalCode: '',
      })
    ).toEqual({
      id: 'customer-1',
      email: 'ada@example.com',
      name: 'Ada Buyer',
      phone: '08010000000',
      deliveryName: 'Delivery Contact',
      deliveryPhone: '08020000000',
      address: '14 Plot Road',
      city: 'Ikeja',
      state: 'Lagos',
      country: 'Nigeria',
      countryCode: 'NG',
      postalCode: '100001',
      latitude: 6.6,
      longitude: 3.35,
    });
  });

  it('drops saved recipient metadata and profile pin when entered destination differs', () => {
    expect(
      buildNewOrderCustomerInfo(baseCustomer, {
        address: '99 Broad Street',
        city: 'Victoria Island',
        state: 'Lagos',
        country: 'Nigeria',
        countryCode: 'NG',
        postalCode: '',
        latitude: 6.43,
        longitude: undefined,
      })
    ).toEqual({
      id: 'customer-1',
      email: 'ada@example.com',
      name: 'Ada Buyer',
      phone: '08010000000',
      address: '99 Broad Street',
      city: 'Victoria Island',
      state: 'Lagos',
      country: 'Nigeria',
      countryCode: 'NG',
      postalCode: '',
      latitude: undefined,
      longitude: undefined,
    });
  });
});
