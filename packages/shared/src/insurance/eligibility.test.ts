import { describe, expect, it } from 'vitest';
import {
  getAssuranceMinOrderValue,
  inferDeviceMakeFromItem,
  inferDeviceTypeFromItem,
  isAccessoryOrGiftItem,
  isAssuranceEligibleItem,
  isLaptopAssuranceItem,
} from './eligibility';

describe('insurance eligibility helpers', () => {
  it('excludes quiz gifts and zero-price items', () => {
    expect(
      isAccessoryOrGiftItem({
        name: 'iPhone 16 Pro Max',
        price: 0,
        isQuizGift: true,
      })
    ).toBe(true);
    expect(
      isAssuranceEligibleItem({
        name: 'iPhone 16 Pro Max',
        price: 1_500_000,
        voucher_token: 'tok-123',
      })
    ).toBe(false);
    expect(
      isAssuranceEligibleItem({
        name: 'iPhone 16 Pro Max',
        price: 0,
      })
    ).toBe(false);
  });

  it('excludes accessories by category or name while keeping primary devices eligible', () => {
    expect(
      isAssuranceEligibleItem({
        name: 'Anker 65W Charger',
        category: 'Accessories',
        price: 120_000,
      })
    ).toBe(false);
    expect(
      isAssuranceEligibleItem({
        name: 'iPhone 16 Silicone Case',
        categorySlug: 'smartphones',
        price: 150_000,
      })
    ).toBe(false);
    expect(
      isAssuranceEligibleItem({
        name: 'MagSafe Power Bank 20000mAh',
        price: 110_000,
      })
    ).toBe(false);

    expect(
      isAssuranceEligibleItem({
        name: 'iPhone 16 Pro Max 256GB',
        category: 'Smartphones',
        price: 1_850_000,
      })
    ).toBe(true);
    expect(
      isAssuranceEligibleItem({
        name: 'Samsung Galaxy S24 Ultra',
        categorySlug: 'phones',
        price: 1_400_000,
      })
    ).toBe(true);
    expect(
      isAssuranceEligibleItem({
        name: 'PlayStation 5 Slim',
        categorySlug: 'gaming',
        price: 850_000,
      })
    ).toBe(true);
  });

  it('enforces MyCover product minimum values for gadgets vs laptops', () => {
    expect(
      isAssuranceEligibleItem({
        name: 'Budget Smartphone',
        categorySlug: 'phones',
        price: 85_000,
      })
    ).toBe(false);
    expect(
      getAssuranceMinOrderValue({
        name: 'MacBook Pro 14',
        categorySlug: 'laptops',
      })
    ).toBe(10_000);
    expect(
      isLaptopAssuranceItem({
        name: 'Dell Latitude 5420',
        price: 95_000,
      })
    ).toBe(true);
    expect(
      isAssuranceEligibleItem({
        name: 'Dell Latitude 5420',
        price: 95_000,
      })
    ).toBe(true);
    expect(
      isAssuranceEligibleItem({
        name: 'MacBook Sleeve 14-inch',
        categorySlug: 'laptop-accessories',
        price: 50_000,
      })
    ).toBe(false);
  });

  it('infers device type and brand make cleanly', () => {
    expect(
      inferDeviceTypeFromItem({ name: 'MacBook Air M3', category: 'Laptops' })
    ).toBe('Laptop');
    expect(
      inferDeviceTypeFromItem({ name: 'iPhone 15 Pro', category: 'Phones' })
    ).toBe('Phone');
    expect(
      inferDeviceTypeFromItem({ name: 'iPad Pro 13', category: 'Tablets' })
    ).toBe('Others');

    expect(inferDeviceMakeFromItem({ name: 'iPhone 15 Pro' })).toBe('Apple');
    expect(
      inferDeviceMakeFromItem({ brand: 'Generic', name: 'Galaxy S24' })
    ).toBe('Samsung');
    expect(inferDeviceMakeFromItem({ name: 'Custom Device' })).toBe('Other');
  });
});
