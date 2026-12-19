import { expect, it } from 'vitest';
import { eligibleListing } from './eligible-listing';

it('requires a single offer to meet both the configuration and the minimum purchase cost', () => {
  const item = {
    id: 'product',
    name: 'iPhone 13 128GB',
    brand: 'Apple',
    category: 'Phones',
    price: 100,
    minimum_order_quantity: 2,
    stock: 4,
    description: null,
    image_url: null,
    status: 'active',
  };
  const check = eligibleListing({
    selection: { storage: [128], conditions: [], colors: [] },
    limit: { amount: 200, exclusive: false },
  });
  expect(check(item)).toBe(true);
  expect(check({ ...item, price: 101 })).toBe(false);
  expect(check({ ...item, name: 'iPhone 13 64GB' })).toBe(false);
});
