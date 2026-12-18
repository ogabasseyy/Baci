import { describe, expect, it } from 'vitest';
import type { Product } from '../types';
import { mergeHomeGridProducts } from './merge-home-grid-products';

const makeCard = (id: string, category = 'Accessories'): Product => ({
  id,
  name: `Item ${id}`,
  price: '₦10,000',
  image: `/${id}.jpg`,
  category,
});

describe('mergeHomeGridProducts', () => {
  it('keeps initial products pinned first, deduplicates, and prioritizes smartphones when no expected order is passed', () => {
    const initial = [makeCard('1', 'Smartphones'), makeCard('2', 'Laptops')];
    const fetched = [
      makeCard('2', 'Laptops'),
      makeCard('3', 'Accessories'),
      makeCard('4', 'Smartphones'),
    ];

    const merged = mergeHomeGridProducts(initial, fetched, 4);

    expect(merged.map((product) => product.id)).toEqual(['1', '2', '4', '3']);
  });

  it('preserves exact SSR expectedIdOrder even when API returns products out of order', () => {
    const initial = [makeCard('1', 'Smartphones')];
    const fetched = [
      makeCard('4', 'Smartphones'),
      makeCard('2', 'Laptops'),
      makeCard('3', 'Accessories'),
    ];

    const merged = mergeHomeGridProducts(initial, fetched, 4, ['2', '3', '4']);

    expect(merged.map((product) => product.id)).toEqual(['1', '2', '3', '4']);
  });
});
