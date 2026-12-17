import { expect, it } from 'vitest';
import { brilStashExpandedPageSchema } from './brilstash-expanded-page';

const id = '30000000-0000-4000-8000-000000000001';
const product = {
  external_id: 'listing',
  product_url: 'https://shop.example.invalid/products/phone',
  title: 'Phone',
  description: 'Approved description.',
  category: 'Phones',
  price_naira: 0.01,
  stock_quantity: 0,
  images: [{ url: 'https://images.example.invalid/phone.jpg' }],
};
const page = {
  status: 'ok',
  products: Array.from({ length: 7 }, (_, i) => ({
    ...product,
    external_id: `listing-${i}`,
  })),
  totalCount: 7,
  totalPages: 1,
  generationId: id,
  credentialId: id,
  payloadDigest: 'a'.repeat(64),
};

it('requires a complete expansion digest and permits larger totals only in expanded mode', () => {
  const expanded = { ...page, totalCount: 3776, totalPages: 38 };
  expect(brilStashExpandedPageSchema.safeParse(expanded).success).toBe(true);
  expect(brilStashExpandedPageSchema.safeParse(page).success).toBe(false);
  expect(
    brilStashExpandedPageSchema.safeParse({
      ...expanded,
      products: Array(101).fill(product),
    }).success
  ).toBe(false);
  expect(
    brilStashExpandedPageSchema.safeParse({
      ...expanded,
      payloadDigest: 'wrong',
    }).success
  ).toBe(false);
});
