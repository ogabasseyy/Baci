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

function descriptionsFor(
  options: Record<string, string>[],
  merchantBaseUrl = 'https://ogabassey.com'
) {
  const product = makeSeoProduct({
    variants: options.map((attributes, i) => ({
      id: String(i),
      product_id: 'p',
      merchant_id: 'm',
      stock_quantity: 1,
      condition: 'new' as const,
      attributes,
    })),
  });
  const schema = generateStorefrontProductSchema(
    product,
    'Store',
    'NGN',
    'NG',
    undefined,
    undefined,
    { merchantBaseUrl }
  );
  return (schema.hasVariant as Record<string, unknown>[]).map(
    (item) => item.description
  );
}

it('distinguishes console editions, cellular tablets, watch bands and computer sizes in variant descriptions', () => {
  expect(
    descriptionsFor([
      { platform: 'PlayStation 4' },
      { platform: 'PlayStation 5' },
      { Connectivity: 'WiFi' },
      { connectivity: 'WiFi + Cellular' },
      { case_size: '49mm', size: '49mm', band: 'Desert Alpine Loop' },
      { case_size: '49mm', band: 'Burgundy Trail Loop' },
      { processor: '11th Gen Intel Core i5', size: '13-inch' },
      { processor: 'i7-1165G7', size: '15-inch' },
      { wattage: '65W', plug_type: 'UK 3-Pin' },
    ])
  ).toEqual([
    'New, PlayStation 4.',
    'New, PlayStation 5.',
    'New, WiFi.',
    'New, WiFi + Cellular.',
    'New, 49mm, Desert Alpine Loop.',
    'New, 49mm, Burgundy Trail Loop.',
    'New, 13-inch, 11th Gen Intel Core i5.',
    'New, 15-inch, i7-1165G7.',
    'New, 65W, UK 3-Pin.',
  ]);
});

it('keeps prices, prose, hidden fields and markup out of option text and leaves other stores unchanged', () => {
  expect(
    descriptionsFor([
      {
        platform: 'PS5 on sale',
        connectivity: '5G ₦6000',
        size: '<b>15</b>',
        processor: 'i7 free shipping',
        band: 'Buy now',
        case_size: '49mm, private',
        pn: 'ABC',
        configuration: 'email@example.com',
        plug_type: 'UK 3-Pin <script>',
      },
    ])
  ).toEqual(['New.']);
  expect(descriptionsFor([{ platform: 'PS5' }], 'https://example.com')).toEqual(
    [undefined]
  );
});
