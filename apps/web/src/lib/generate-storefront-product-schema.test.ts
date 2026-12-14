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

it('separates Milanese band sizes, screen sizes, and common laptop configuration formats', () => {
  expect(
    descriptionsFor([
      { band: 'Black Titanium Milanese Loop', band_size: 'M' },
      { band: 'Black Titanium Milanese Loop', band_size: 'L' },
      { size: '55' },
      { size: '65' },
      {
        storage: '512GB PCIe NVMe SSD (🧩 UPGRADABLE)',
        ram: '16GB DDR5-5600 RAM (2×8GB, 🧩 UPGRADABLE)',
        gpu: '8GB NVIDIA RTX 4070 Graphics',
      },
      { storage: '1TB SSD', ram: '32GB RAM', display_type: 'FHD Non-Touch' },
      {
        storage: '512GB + 1TB',
        ram: '8GB free shipping',
        size: '999999',
        band_size: '<b>',
      },
    ])
  ).toEqual([
    'New, Black Titanium Milanese Loop, band size M.',
    'New, Black Titanium Milanese Loop, band size L.',
    'New, size 55.',
    'New, size 65.',
    'New, 512GB storage, 16GB RAM, 8GB NVIDIA RTX 4070 Graphics.',
    'New, 1TB storage, 32GB RAM, FHD Non-Touch.',
    'New.',
  ]);
});

it('preserves the distinction between touch and non-touch screens and names console regions', () => {
  expect(
    descriptionsFor([
      { display: '15.6-inch FHD non-touch display' },
      { display_type: '14" TOUCHSCREEN Display' },
      { display: '15.6-inch UHD+ 3840x2400 Touch' },
      { platform: 'PS5', region: 'Japan' },
      { platform: 'PS5', region: 'Europe' },
      { series: 'Crystal UHD', size: '43' },
      { region: 'Buy now', display_type: 'Touchscreen at ₦90,000' },
    ])
  ).toEqual([
    'New, Non-touch.',
    'New, Touchscreen.',
    'New, Touchscreen.',
    'New, PS5, Japan.',
    'New, PS5, Europe.',
    'New, size 43, Crystal UHD.',
    'New.',
  ]);
});

it('does not infer a touchscreen from negated prose or cut a long option in half', () => {
  expect(descriptionsFor([{ display: 'Without touch display' }])).toEqual([
    'New.',
  ]);
  const [text] = descriptionsFor([
    {
      storage: '512GB',
      ram: '32GB',
      color: 'Natural Titanium',
      sim_type: 'Physical + eSIM',
      case_size: '49mm',
      band: 'Natural Titanium Milanese Loop',
      band_size: 'M',
      connectivity: 'GPS + Cellular',
      platform: 'PlayStation 5',
      processor: '11th Gen Intel Core i7',
    },
  ]);
  expect(String(text).length).toBeLessThanOrEqual(150);
  expect(String(text)).toMatch(/(?:49mm|Loop|size M|Core i7)\.$/);
});

it('checks the second screen field and avoids partial compound capacities', () => {
  expect(
    descriptionsFor([
      { display_type: 'FHD', display: '14" TOUCHSCREEN Display' },
      { storage: '512GB SSD + 1TB HDD', ram: '8GB RAM + 8GB extended' },
      { storage: '512GB SSD / 256GB SSD', ram: '8GB DDR4 or 16GB' },
    ])
  ).toEqual(['New, FHD, Touchscreen.', 'New.', 'New.']);
});

it('recognises a WQXGA touchscreen in the secondary display field', () => {
  expect(
    descriptionsFor([{ display: '14" WQXGA Touchscreen Display' }])
  ).toEqual(['New, Touchscreen.']);
});

it('only describes complete display formats and unambiguous memory totals', () => {
  expect(
    descriptionsFor([
      { display: 'Touchscreen, not a non-touch display' },
      { ram: '16GB DDR5 (2x8GB or 2x16GB)' },
      { ram: '16GB DDR5 (2x8GB)' },
      { ram: '16GB DDR5 (2x8GB) or (2x16GB)' },
    ])
  ).toEqual(['New.', 'New.', 'New, 16GB RAM.', 'New.']);
});

it('only expands repeated Ogabassey descriptions using the corresponding variant options', () => {
  const options: Record<string, string>[] = [
    { size: '32', resolution: 'HD', features: 'HDR, AirPlay' },
    { size: '32', resolution: 'HD' },
    { size: '43', resolution: '4K', series: 'Premium' },
  ];
  expect(descriptionsFor(options)).toEqual([
    'New, size 32, HD, HDR, AirPlay.',
    'New, size 32, HD.',
    'New, size 43.',
  ]);
  expect(descriptionsFor(options, 'https://example.com')).toEqual([
    undefined,
    undefined,
    undefined,
  ]);
});

it('identifies digital gift codes without publishing arbitrary supplier format text', () => {
  expect(
    descriptionsFor([
      { format: 'Digital code' },
      { format: 'Digital code - call for price' },
      { format: 'Internal supplier note' },
    ])
  ).toEqual(['New, Digital code.', 'New.', 'New.']);
});
