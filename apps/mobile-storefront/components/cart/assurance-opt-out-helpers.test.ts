import { describe, expect, it } from '@jest/globals';
import {
  type StorefrontAccessoryProduct,
  selectProtectiveAccessories,
  toAccessoryCartItem,
} from './assurance-opt-out-helpers';

describe('assurance-opt-out-helpers', () => {
  it('prioritizes in-stock non-variant protective accessories and caps to 3 items', () => {
    const products: StorefrontAccessoryProduct[] = [
      { id: '1', name: 'USB Cable', price: 3000 },
      { id: '2', name: 'Tempered Glass Screen Protector', price: 5000 },
      {
        id: '3',
        name: 'Out of Stock Case',
        price: 4000,
        manage_stock: true,
        stock: 0,
      },
      { id: '4', name: 'Variant Case', price: 4000, has_variants: true },
      { id: '5', name: 'Silicone Phone Case', price: 7000 },
      { id: '6', name: 'Fast Charger', price: 15000 },
    ];

    const selected = selectProtectiveAccessories(products);
    expect(selected.map((p) => p.id)).toEqual(['2', '5', '1']);
  });

  it('maps product into cart item shape with fallback slug and imageLarge', () => {
    expect(
      toAccessoryCartItem({
        id: 'acc-1',
        name: 'MagSafe Case',
        price: 8500,
        imageLarge: 'https://cdn.example.com/case.jpg',
      })
    ).toEqual({
      product_id: 'acc-1',
      slug: 'acc-1',
      name: 'MagSafe Case',
      brand: undefined,
      category: undefined,
      category_slug: undefined,
      price: 8500,
      quantity: 1,
      image_url: 'https://cdn.example.com/case.jpg',
    });
  });
});
