import { expect, it } from 'vitest';
import { eventSchema } from './storefront-agent-ui-event';

const card = {
  brand: null,
  category: 'Phones',
  description: null,
  hasVariants: false,
  id: 'phone',
  imageUrl: null,
  manageStock: false,
  name: 'Phone',
  price: 450000,
  slug: 'phone',
  stock: null,
};
const event = {
  intent: 'details',
  products: [card],
  title: 'Phones',
  type: 'present_products',
};

it('accepts a product presentation event at the card limit', () => {
  const atLimit = { ...event, products: Array(6).fill(card) };
  expect(eventSchema.parse(atLimit)).toEqual(atLimit);
});

it.each([
  { products: [] },
  { products: Array(7).fill(card) },
  { title: ' '.repeat(10) },
  { type: 'open_arbitrary_url' },
  { intent: 'pay_now' },
  { actions: ['pay'] },
])('rejects an invalid event property %j', (change) => {
  expect(eventSchema.safeParse({ ...event, ...change }).success).toBe(false);
});
