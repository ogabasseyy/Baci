import { expect, it } from 'vitest';
import { ogabasseyVpsReplySchema as schema } from './ogabassey-vps-reply';

const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const product = { id, slug: 'iphone-11', price: 200000, variantId: id };
const data = { merchantId: id, text: 'Here it is', products: [product] };
it('allows a bounded selection but rejects unknown actions, malformed ids and excess cards', () => {
  expect(schema.parse(data)).toEqual(data);
  for (const value of [
    { ...data, action: 'pay' },
    { ...data, products: [{ ...product, price: null }] },
    { ...data, products: [{ ...product, variantId: null }] },
    { ...data, products: Array(4).fill(product) },
    { ...data, products: [{ ...product, id: 'unknown' }] },
    { ...data, text: 'x'.repeat(2401) },
  ])
    expect(schema.safeParse(value).success).toBe(false);
});
