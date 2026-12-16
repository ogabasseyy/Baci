import { describe, expect, it } from 'vitest';
import {
  inferDeviceMakeFromItem,
  inferDeviceTypeFromItem,
  resolveAssuranceMyCoverProductId,
} from './device-classification';

describe('device-classification', () => {
  it('classifies laptops, phones, and other eligible devices', () => {
    expect(
      inferDeviceTypeFromItem({ name: 'MacBook Pro M4', category: 'Laptops' })
    ).toBe('Laptop');
    expect(
      inferDeviceTypeFromItem({
        name: 'iPhone 16 Pro',
        category: 'Smartphones',
      })
    ).toBe('Phone');
    expect(
      inferDeviceTypeFromItem({
        name: 'PlayStation 5 Slim',
        category: 'Gaming',
      })
    ).toBe('Others');
  });

  it('infers device make from explicit brand or model name', () => {
    expect(inferDeviceMakeFromItem({ brand: 'Apple', name: 'Phone' })).toBe(
      'Apple'
    );
    expect(
      inferDeviceMakeFromItem({ brand: 'Generic', name: 'Galaxy S24 Ultra' })
    ).toBe('Samsung');
    expect(inferDeviceMakeFromItem({ name: 'Unknown Gadget' })).toBe('Other');
  });

  it('routes sub-100k laptops to Laptop Basic and >=100k devices to Gadget V2', () => {
    expect(
      resolveAssuranceMyCoverProductId({
        isLaptop: true,
        insuredValue: 75_000,
        gadgetProductId: 'gadget-v2',
        laptopProductId: 'laptop-basic',
      })
    ).toBe('laptop-basic');

    expect(
      resolveAssuranceMyCoverProductId({
        isLaptop: true,
        insuredValue: 150_000,
        gadgetProductId: 'gadget-v2',
        laptopProductId: 'laptop-basic',
      })
    ).toBe('gadget-v2');

    expect(
      resolveAssuranceMyCoverProductId({
        isLaptop: false,
        insuredValue: 1_800_000,
        gadgetProductId: 'gadget-v2',
        laptopProductId: 'laptop-basic',
        assurancePlanId: 'primeprotect_plus',
      })
    ).toBe('4ee0455d-2ffb-4b3b-8849-935d6269d9ad');

    expect(
      resolveAssuranceMyCoverProductId({
        isLaptop: false,
        insuredValue: 610_000,
        gadgetProductId: 'gadget-v2',
        laptopProductId: 'laptop-basic',
        assurancePlanId: null,
      })
    ).toBe('gadget-v2');
  });
});
