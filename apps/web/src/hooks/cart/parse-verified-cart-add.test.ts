import { describe, expect, it } from 'vitest';
import { verifiedCartAddSchema } from '@/schemas/verified-cart-add';
import { parseVerifiedCartAdd } from './parse-verified-cart-add';

function buildValidRecord() {
  return {
    operationId: crypto.randomUUID(),
    merchantId: crypto.randomUUID(),
    epoch: null,
    createdAt: Date.now(),
    productId: crypto.randomUUID(),
    slug: 'iphone-13',
    name: 'iPhone 13',
    variantId: crypto.randomUUID(),
    attributes: { color: 'Blue', storage: '128GB' },
    condition: 'used' as const,
    price: 450000,
    image: 'https://cdn.ogabassey.com/media/iphone-13.avif',
    binding: {
      cartId: crypto.randomUUID(),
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
        binding: { cartId: crypto.randomUUID(), version: 1, extra: true },
      },
    ];

    for (const candidate of invalidPayloads) {
      expect(verifiedCartAddSchema.safeParse(candidate).success).toBe(false);
      expect(parseVerifiedCartAdd(candidate)).toBeNull();
    }
  });
});
