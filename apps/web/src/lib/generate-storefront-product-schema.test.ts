import { describe, expect, it } from 'vitest';
import { generateStorefrontProductSchema } from './generate-storefront-product-schema';
import { makeSeoProduct } from './seo-utils-product-schema-test-helper';

describe('generateStorefrontProductSchema', () => {
  it('forwards schema options while supplying durable narrative copy', () => {
    const schema = generateStorefrontProductSchema(
      makeSeoProduct({
        name: 'Phone',
        description: 'Buy this phone for ₦350,000.',
      }),
      'Ogabassey',
      'NGN',
      'NG',
      undefined,
      undefined,
      {
        acceptedPaymentMethods: ['Pay on delivery'],
        merchantBaseUrl: 'https://ogabassey.com',
        productUrl: 'https://ogabassey.com/smartphones/phone',
      }
    );

    expect(schema['@id']).toBe(
      'https://ogabassey.com/smartphones/phone#product'
    );
    expect((schema.offers as Record<string, unknown>).seller).toMatchObject({
      '@id': 'https://ogabassey.com/#online-store',
    });
    expect(schema.description).toBe(
      'Buy Phone from Ogabassey. Best prices, fast delivery, and secure payments.'
    );
    expect(schema.url).toBe('https://ogabassey.com/smartphones/phone');
    expect(schema.offers).toMatchObject({
      acceptedPaymentMethod: ['https://schema.org/COD'],
    });
  });
});

it('describes the actual Ogabassey variant without copying marketing text, price or internal fields', () => {
  const base = { product_id: 'p', merchant_id: 'm', stock_quantity: 1 };
  const product = makeSeoProduct({
    variants: [
      {
        ...base,
        id: 'a',
        condition: 'open_box',
        attributes: {
          Storage: '128GB',
          ram: '8GB',
          color: 'Blue',
          sim_type: 'eSIM LOCKED',
          pn: 'private',
        },
      },
      {
        ...base,
        id: 'b',
        condition: 'used',
        attributes: {
          storage: '256GB',
          color: '₦90,000',
          sim_type: '<b>free</b>',
        },
      },
      { ...base, id: 'c', attributes: { pn: 'test' } },
    ],
  });
  const schemaFor = (merchantBaseUrl: string) =>
    generateStorefrontProductSchema(
      product,
      'Store',
      'NGN',
      'NG',
      undefined,
      undefined,
      { merchantBaseUrl }
    );
  const schema = schemaFor('https://ogabassey.com');
  expect(schema.hasVariant).toMatchObject([
    { description: 'Open box, 128GB storage, 8GB RAM, eSIM LOCKED, Blue.' },
    { description: 'Used, 256GB storage.' },
    { name: expect.any(String) },
  ]);
  const variants = schema.hasVariant as Record<string, unknown>[];
  expect(variants[2]).not.toHaveProperty('description');
  const other = schemaFor('https://example.com').hasVariant as Record<
    string,
    unknown
  >[];
  expect(other[0]).not.toHaveProperty('description');
});
