import { describe, expect, it } from 'vitest';
import {
  santaProductLookupResponseSchema,
  santaProductLookupSchema,
} from './santa-product-lookup';

describe('santaProductLookupSchema', () => {
  it('trims the requested product name', () => {
    expect(santaProductLookupSchema.parse({ name: '  Phone  ' })).toEqual({
      name: 'Phone',
    });
  });

  it('rejects blank product names', () => {
    expect(santaProductLookupSchema.safeParse({ name: '   ' }).success).toBe(
      false
    );
  });

  it('rejects overlong product names', () => {
    expect(
      santaProductLookupSchema.safeParse({ name: 'p'.repeat(201) }).success
    ).toBe(false);
  });

  it('preserves a valid exact product id and rejects malformed ids', () => {
    const productId = '19eac224-80a3-449f-a2a3-f37571d2463d';
    expect(
      santaProductLookupSchema.parse({ name: 'Phone', productId })
    ).toEqual({
      name: 'Phone',
      productId,
    });
    expect(
      santaProductLookupSchema.safeParse({ name: 'Phone', productId: 'Phone' })
        .success
    ).toBe(false);
  });
});

describe('santaProductLookupResponseSchema', () => {
  const product = {
    id: 'prod-1',
    name: 'Phone',
    slug: 'phone',
    description: 'A phone',
    price: 100,
    max_discount_percentage: 2,
    image: 'https://img/phone.jpg',
    imageLarge: 'https://img/phone-large.jpg',
    imageHint: 'phone',
    status: 'active',
    merchant_id: 'merchant-1',
    stock: 4,
    manage_stock: true,
    brand: 'Acme',
    sku: 'SKU-1',
    gtin: '',
    mpn: '',
  } as const;

  it('accepts a resolved product payload', () => {
    expect(
      santaProductLookupResponseSchema.parse({ product }).product
    ).toMatchObject({ id: 'prod-1', name: 'Phone' });
  });

  it('preserves the verified lookup currency alongside the product', () => {
    expect(
      santaProductLookupResponseSchema.parse({ product, currency: 'NGN' })
        .currency
    ).toBe('NGN');
  });

  it('accepts an unresolved lookup', () => {
    expect(
      santaProductLookupResponseSchema.parse({ product: null }).product
    ).toBeNull();
  });

  it('preserves optional variant and minimum order quantity fields', () => {
    expect(
      santaProductLookupResponseSchema.parse({
        product: {
          ...product,
          has_variants: false,
          minimum_order_quantity: 2,
        },
      }).product
    ).toMatchObject({
      has_variants: false,
      minimum_order_quantity: 2,
    });

    expect(
      santaProductLookupResponseSchema.safeParse({
        product: { ...product, has_variants: 'no' },
      }).success
    ).toBe(false);

    expect(
      santaProductLookupResponseSchema.safeParse({
        product: { ...product, minimum_order_quantity: -1 },
      }).success
    ).toBe(false);
  });

  it('rejects payloads with invalid product data', () => {
    expect(
      santaProductLookupResponseSchema.safeParse({
        product: { ...product, price: '100' },
      }).success
    ).toBe(false);
  });
});
