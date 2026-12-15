import { expect, it } from 'vitest';
import { verifiedCartAddSchema } from './verified-cart-add';

it('validates only a public variant selection and a bounded operation identity', () => {
  const data = {
    operationId: crypto.randomUUID(),
    merchantId: crypto.randomUUID(),
    epoch: null,
    createdAt: Date.now(),
    productId: crypto.randomUUID(),
    slug: 'iphone-11',
    name: 'iPhone 11',
    variantId: crypto.randomUUID(),
    attributes: { color: 'Blue' },
    price: 100,
    image: 'blue',
    binding: null,
  };
  expect(verifiedCartAddSchema.safeParse(data).success).toBe(true);
  expect(
    verifiedCartAddSchema.safeParse({ ...data, token: 'private' }).success
  ).toBe(false);
  expect(
    verifiedCartAddSchema.safeParse({
      ...data,
      binding: { cartId: 'x', version: -1 },
    }).success
  ).toBe(false);
});
