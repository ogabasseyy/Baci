import { describe, expect, it } from 'vitest';
import {
  type ProtectiveAccessoryCandidate,
  selectProtectiveAccessories,
} from './protective-accessories';

describe('selectProtectiveAccessories', () => {
  it('filters out zero-price, variant, and out-of-stock products', () => {
    const items: ProtectiveAccessoryCandidate[] = [
      { id: '1', name: 'Free Pouch', price: 0 },
      { id: '2', name: 'Variant Case', price: 5000, has_variants: true },
      {
        id: '3',
        name: 'Out of Stock Guard',
        price: 3000,
        manage_stock: true,
        stock: 0,
      },
      {
        id: '4',
        name: 'Tempered Glass',
        price: 4500,
        manage_stock: true,
        stock: 5,
      },
    ];

    expect(selectProtectiveAccessories(items).map((item) => item.id)).toEqual([
      '4',
    ]);
  });

  it('prioritizes protective accessories and caps at 3 items', () => {
    const items: ProtectiveAccessoryCandidate[] = [
      { id: 'a1', name: 'USB-C Cable', price: 5000 },
      { id: 'a2', name: 'MagSafe Case', price: 15000 },
      { id: 'a3', name: 'Charging Brick', price: 18000 },
      { id: 'a4', name: 'Privacy Screen Protector', price: 7000 },
      { id: 'a5', name: 'Laptop Sleeve', category: 'Protection', price: 22000 },
    ];

    expect(selectProtectiveAccessories(items).map((item) => item.id)).toEqual([
      'a2',
      'a4',
      'a5',
    ]);
  });
});
