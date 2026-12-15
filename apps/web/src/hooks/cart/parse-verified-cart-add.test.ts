import { describe, expect, it } from 'vitest';
import { verifiedCartAddSchema } from '@/schemas/verified-cart-add';
import { parseVerifiedCartAdd } from './parse-verified-cart-add';

const FIXED_OPERATION_ID = '11111111-1111-4111-8111-111111111111';
const FIXED_MERCHANT_ID = '22222222-2222-4222-8222-222222222222';
const FIXED_PRODUCT_ID = '33333333-3333-4333-8333-333333333333';
const FIXED_VARIANT_ID = '44444444-4444-4444-8444-444444444444';
const FIXED_CART_ID = '55555555-5555-4555-8555-555555555555';
const FIXED_CREATED_AT = 1_765_800_000_000;

function buildValidRecord() {
  return {
    operationId: FIXED_OPERATION_ID,
    merchantId: FIXED_MERCHANT_ID,
    epoch: null,
    createdAt: FIXED_CREATED_AT,
    productId: FIXED_PRODUCT_ID,
    slug: 'iphone-13',
    name: 'iPhone 13',
    variantId: FIXED_VARIANT_ID,
    attributes: { color: 'Blue', storage: '128GB' },
    condition: 'used' as const,
    price: 450000,
    image: 'https://cdn.ogabassey.com/media/iphone-13.avif',
    binding: {
      cartId: FIXED_CART_ID,
      version: 2,
    },
  };
}

describe('parseVerifiedCartAdd', () => {
  it('matches verifiedCartAddSchema across valid payloads', () => {
    const base = buildValidRecord();
    const validPayloads = [
      base,
      { ...base, condition: undefined, binding: null, epoch: 'epoch-1' },
      { ...base, attributes: {}, image: '' },
    ];

    for (const candidate of validPayloads) {
      expect(verifiedCartAddSchema.safeParse(candidate).success).toBe(true);
      const parsed = parseVerifiedCartAdd(candidate);
      expect(parsed).not.toBeNull();
      expect(JSON.stringify(parsed)).toBe(
        JSON.stringify(verifiedCartAddSchema.parse(candidate))
      );
    }
  });

  it('matches verifiedCartAddSchema rejections for unknown keys, invalid GUIDs/UUIDs, bounds, and bindings', () => {
    const base = buildValidRecord();
    const invalidPayloads: unknown[] = [
      null,
      [],
      'invalid',
      { ...base, token: 'private-secret' },
      { ...base, operationId: 'not-a-uuid' },
      { ...base, merchantId: 'not-a-guid' },
      { ...base, epoch: 'x'.repeat(81) },
      { ...base, createdAt: 0 },
      { ...base, createdAt: 1.5 },
      { ...base, slug: '' },
      { ...base, slug: 's'.repeat(301) },
      { ...base, name: '' },
      { ...base, variantId: 'bad' },
      { ...base, attributes: { ['k'.repeat(81)]: 'Blue' } },
      { ...base, attributes: { color: 'v'.repeat(257) } },
      { ...base, condition: 'broken' },
      { ...base, price: 0 },
      { ...base, price: Number.NaN },
      { ...base, image: 'i'.repeat(2049) },
      { ...base, binding: { cartId: 'bad', version: -1 } },
      {
        ...base,
        binding: { cartId: FIXED_CART_ID, version: 1, extra: true },
      },
    ];

    for (const candidate of invalidPayloads) {
      expect(verifiedCartAddSchema.safeParse(candidate).success).toBe(false);
      expect(parseVerifiedCartAdd(candidate)).toBeNull();
    }
  });
});
