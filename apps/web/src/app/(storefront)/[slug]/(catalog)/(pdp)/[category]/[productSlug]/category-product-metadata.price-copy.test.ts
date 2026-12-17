import { describe, expect, it } from 'vitest';
import { buildCategoryProductMetadata } from './category-product-metadata';

type Input = Parameters<typeof buildCategoryProductMetadata>[0];

function input(product: Partial<Input['product']>): Input {
  return {
    baseUrl: 'https://ogabassey.com',
    storeSlug: 'ogabassey',
    merchant: {
      business_name: 'Ogabassey',
      country: 'NG',
      slug: 'ogabassey',
      is_published: true,
    } as Input['merchant'],
    product: {
      id: 'iphone-13-product',
      brand: 'Apple',
      gtin: '',
      mpn: '',
      image: '',
      imageHint: '',
      imageLarge: '',
      stock: 0,
      name: 'iPhone 13',
      slug: 'iphone-13',
      description:
        'An A15 Bionic iPhone with a 6.1-inch OLED display and dual rear cameras.',
      price: 390_500,
      min_variant_price: 390_500,
      max_variant_price: 500_000,
      manage_stock: false,
      has_variants: true,
      status: 'active',
      category: 'Smartphones',
      categories: { name: 'Smartphones', slug: 'smartphones' },
      ...product,
    },
  };
}

describe('categorized PDP search copy uses current price data', () => {
  it('uses current pricing across social metadata when imported copy uses compact or encoded prices', () => {
    const metadata = buildCategoryProductMetadata(
      input({
        meta_title: 'iPhone 13 Price – N350k',
        meta_description: '<p>Buy iPhone 13 for ₦&nbsp;350,000.</p>',
      })
    );
    expect(metadata.title).toEqual({
      absolute: 'iPhone 13 Price in Nigeria (From ₦390,500) | Ogabassey',
    });
    expect(metadata.description).toContain('₦390,500');
    expect(metadata.description).not.toMatch(/350|nbsp/);
    expect(metadata.openGraph?.description).toBe(metadata.description);
    expect(metadata.twitter?.description).toBe(metadata.description);
  });

  it('does not let the imported iPhone 13 boilerplate hide the current price range', () => {
    const metadata = buildCategoryProductMetadata(
      input({
        meta_description:
          'Buy iPhone 13 in Nigeria from Ogabassey. Confirm specs, condition, variants and availability.',
      })
    );

    expect(metadata.description).toContain('₦390,500');
    expect(metadata.description).not.toContain(
      'Confirm specs, condition, variants and availability'
    );
    expect(metadata.openGraph?.description).toBe(metadata.description);
    expect(metadata.twitter?.description).toBe(metadata.description);
  });

  it('replaces the stale iPhone 14 Pro Max price claims instead of rebinding them to the wrong SKU', () => {
    const metadata = buildCategoryProductMetadata(
      input({
        name: 'iPhone 14 Pro Max',
        slug: 'iphone-14-pro-max',
        price: 820_000,
        min_variant_price: 820_000,
        max_variant_price: 1_500_000,
        meta_title: 'iPhone 14 Pro Max Price – From ₦875,000',
        meta_description:
          'Used iPhone 14 Pro Max 256GB physical SIM + eSIM starts at ₦875,000. Open-box options start at ₦1,000,000. Compare storage and SIM types.',
      })
    );

    expect(metadata.title).toEqual({
      absolute: 'iPhone 14 Pro Max Price in Nigeria (From ₦820,000)',
    });
    expect(metadata.description).toContain('₦820,000');
    expect(metadata.description).not.toMatch(
      /875,000|1,000,000|256GB physical SIM/
    );
    expect(metadata.openGraph?.description).toBe(metadata.description);
  });

  it('prepends live starting price while preserving useful merchant-authored descriptions on Ogabassey', () => {
    const description =
      'Compare iPhone 13 storage and condition options, A15 Bionic performance and its 6.1-inch OLED display before choosing your device.';
    const metadata = buildCategoryProductMetadata(
      input({ meta_description: description })
    );

    expect(metadata.description).toContain('From ₦390,500 on Ogabassey.');
    expect(metadata.description).toContain('Compare iPhone 13 storage');
  });

  it('does not advertise an old price when all managed variants are unavailable', () => {
    const metadata = buildCategoryProductMetadata(
      input({
        manage_stock: true,
        stock_quantity: 0,
        min_variant_price: undefined,
        max_variant_price: undefined,
        variants: [
          {
            id: 'iphone-13-variant',
            product_id: 'iphone-13-product',
            merchant_id: 'ogabassey-merchant',
            attributes: { storage: '128GB' },
            price_override: 390_500,
            stock_quantity: 0,
          },
        ],
        description:
          'Buy this iPhone 13 for ₦350,000. A15 Bionic and 128GB storage.',
        meta_title: 'iPhone 13 Price – From ₦350,000',
        meta_description:
          'Buy iPhone 13 from ₦350,000. Confirm selected storage and condition.',
      })
    );

    expect(metadata.title).toEqual({
      absolute: 'iPhone 13 Price in Nigeria | Ogabassey',
    });
    expect(metadata.description).not.toMatch(/350,000|390,500/);
  });

  it('preserves a gift-card denomination that is part of the product identity', () => {
    const metadata = buildCategoryProductMetadata(
      input({
        name: 'PSN Gift Card £50 GBP',
        slug: 'psn-gift-card-50-gbp',
        meta_title: 'PSN Gift Card £50 GBP Price in Nigeria',
        meta_description:
          'PSN Gift Card £50 GBP for a UK PlayStation account. Compare the current price and confirm your account region before checkout.',
      })
    );

    expect(metadata.title).toEqual({
      absolute: 'PSN Gift Card £50 GBP Price in Nigeria (From ₦390,500)',
    });
    expect(metadata.description).toContain('From ₦390,500 on Ogabassey.');
    expect(metadata.description).toContain('UK PlayStation account');
  });

  it('avoids duplicating the live NGN amount in title or description when durable identity copy already includes it', () => {
    const metadata = buildCategoryProductMetadata(
      input({
        name: 'Ogabassey Gift Card ₦50,000',
        slug: 'ogabassey-gift-card-50000',
        price: 50_000,
        min_variant_price: 50_000,
        max_variant_price: 100_000,
        has_variants: false,
        meta_title: 'Ogabassey Gift Card ₦50,000 in Nigeria',
        meta_description:
          'Ogabassey Gift Card ₦50,000 redeemable across smartphones, laptops and gaming accessories in Nigeria with instant digital code delivery.',
      })
    );

    expect(metadata.title).toEqual({
      absolute: 'Ogabassey Gift Card ₦50,000 in Nigeria | Ogabassey',
    });
    expect(metadata.description).toContain('Ogabassey Gift Card ₦50,000');
    expect(metadata.description).not.toContain('From ₦50,000 on Ogabassey.');

    const ungroupedFormat = buildCategoryProductMetadata(
      input({
        name: 'Ogabassey Gift Card NGN 50000',
        slug: 'ogabassey-gift-card-ngn-50000',
        price: 50_000,
        min_variant_price: 50_000,
        max_variant_price: 100_000,
        has_variants: false,
        meta_title: 'Ogabassey Gift Card NGN 50000.00 in Nigeria',
        meta_description:
          'Ogabassey Gift Card NGN 50000 redeemable across smartphones, laptops and gaming accessories in Nigeria with instant digital code delivery.',
      })
    );
    expect(ungroupedFormat.title).toEqual({
      absolute: 'Ogabassey Gift Card NGN 50000.00 in Nigeria | Ogabassey',
    });
    expect(ungroupedFormat.description).not.toContain(
      'From ₦50,000 on Ogabassey.'
    );

    const discountedDenomination = buildCategoryProductMetadata(
      input({
        name: 'Ogabassey Gift Card ₦50,000',
        slug: 'ogabassey-gift-card-50000',
        price: 47_500,
        min_variant_price: 47_500,
        max_variant_price: 47_500,
        has_variants: false,
        meta_title: 'Ogabassey Gift Card ₦50,000 in Nigeria',
        meta_description:
          'Ogabassey Gift Card ₦50,000 redeemable across smartphones, laptops and gaming accessories in Nigeria with instant digital code delivery.',
      })
    );
    expect(discountedDenomination.title).toEqual({
      absolute: 'Ogabassey Gift Card ₦50,000 in Nigeria (₦47,500) | Ogabassey',
    });
    expect(discountedDenomination.description).toContain(
      '₦47,500 on Ogabassey.'
    );
  });

  it('still enriches live starting price when merchant copy mentions an unrelated NGN fee', () => {
    const metadata = buildCategoryProductMetadata(
      input({
        meta_title: 'iPhone 13 with ₦15,000 Protection Plan',
        meta_description:
          'Includes optional ₦15,000 screen protection plan. Compare iPhone 13 storage, A15 Bionic performance and its 6.1-inch OLED display across Nigeria.',
      })
    );

    expect(metadata.title).toEqual({
      absolute: 'iPhone 13 Price in Nigeria (From ₦390,500) | Ogabassey',
    });
    expect(metadata.description).toContain('₦390,500 - ₦500,000');
    expect(metadata.description).not.toContain('₦15,000');
  });
});

describe('Ogabassey category guidance', () => {
  it.each([
    ['playstation-5', 'console'],
    ['accessories', 'device'],
    ['laptops', 'processor'],
    ['gift-cards', 'account region'],
    ['smartphones', 'storage'],
  ])('uses the current range and relevant buying checks for %s', (slug, term) => {
    const request = input({
      categories: { name: slug, slug },
    });
    const metadata = buildCategoryProductMetadata(request);
    expect(metadata.description).toContain(term);
    expect(metadata.description).toContain('₦390,500');
    expect(metadata.description).toContain('₦500,000');
    expect(metadata.openGraph?.description).toBe(metadata.description);
    expect(metadata.twitter?.description).toBe(metadata.description);
    const other = buildCategoryProductMetadata({
      ...request,
      baseUrl: 'https://example.org',
      merchant: { ...request.merchant, slug: 'other' },
    });
    expect(other.description).not.toContain('₦500,000');
  });
});

it('keeps the full authored snippet and starting price when only a short prefix fits', () => {
  const text =
    'Compare UK used and open-box iPhone 13 prices for 128GB, 256GB and 512GB. Select the same storage size to see what the change in condition costs.';
  const m = buildCategoryProductMetadata(input({ meta_description: text }));
  expect(m.description).toBe(`From ₦390,500. ${text}`);
  expect(m.description?.length).toBeLessThanOrEqual(160);
  expect(m.openGraph?.description).toEqual(m.description);
});

it('does not append the same cached description after adding a price', () => {
  const text = 'Need mobile data? Choose a physical SIM or eSIM.';
  const result = buildCategoryProductMetadata(
    input({ description: text, meta_description: text })
  );
  expect(result.description).toBe(`From ₦390,500 on Ogabassey. ${text}`);
  expect(result.openGraph?.description).toBe(result.description);
  expect(result.twitter?.description).toBe(result.description);
});
