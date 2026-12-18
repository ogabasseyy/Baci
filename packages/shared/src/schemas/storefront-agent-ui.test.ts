import { expect, it } from 'vitest';
import { MAX_PRODUCT_SLUG_LENGTH } from '../constants/max-product-slug-length';
import { responseSchema } from './storefront-agent-ui';

const product = {
  brand: null,
  category: 'Phones',
  description: null,
  hasVariants: false,
  id: 'phone-1',
  imageUrl: null,
  manageStock: true,
  name: 'iPhone 15',
  price: 450000,
  slug: 'x'.repeat(MAX_PRODUCT_SLUG_LENGTH),
  stock: 2,
};
const event = {
  type: 'present_products',
  intent: 'details',
  title: 'Phones',
  products: [product],
};
const reply = { version: 1, text: 'Current phone options', events: [event] };

it('accepts the current envelope and a maximum-length product slug', () => {
  expect(responseSchema.parse(reply)).toEqual(reply);
});

it.each([
  { ...reply, version: 2 },
  { ...reply, events: [{ ...event, type: 'arbitrary_action' }] },
  { ...reply, events: [{ ...event, products: Array(7).fill(product) }] },
  {
    ...reply,
    events: [
      {
        ...event,
        products: [
          { ...product, slug: 'x'.repeat(MAX_PRODUCT_SLUG_LENGTH + 1) },
        ],
      },
    ],
  },
  { ...reply, events: [{ ...event, products: [{ ...product, price: -1 }] }] },
])('rejects an unsupported or out-of-bounds envelope', (value) => {
  expect(responseSchema.safeParse(value).success).toBe(false);
});
