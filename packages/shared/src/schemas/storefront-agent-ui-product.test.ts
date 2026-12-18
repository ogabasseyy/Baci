import { expect, it } from 'vitest';
import { productSchema } from './storefront-agent-ui-product';

const phone = {
  brand: 'Apple',
  category: 'Phones',
  description: null,
  hasVariants: true,
  id: 'iphone-15',
  imageUrl: 'http://example.test/phone.jpg',
  manageStock: true,
  name: 'iPhone 15',
  price: 0,
  slug: null,
  stock: 0,
};

it('preserves a legacy HTTP image and allows an absent route slug', () => {
  expect(productSchema.parse(phone)).toEqual(phone);
});

it.each([
  { imageUrl: 'file:///phone.jpg' },
  { quantity: 0 },
  { quantity: 100 },
  { availableConditions: Array(21).fill('used') },
  { stock: -1 },
  { price: Number.POSITIVE_INFINITY },
  { name: '' },
])('rejects an invalid card property %j', (change) => {
  expect(productSchema.safeParse({ ...phone, ...change }).success).toBe(false);
});
