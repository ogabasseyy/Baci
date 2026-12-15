import { describe, expect, it } from 'vitest';
import type { ProductCondition, ProductVariant } from '@/lib/products';
import { buildCategoryProductMetadata } from './category-product-metadata';

type Input = Parameters<typeof buildCategoryProductMetadata>[0];
function variant(
  price: number,
  storage: string,
  condition: ProductCondition = 'new',
  extras: Record<string, string> = {}
): ProductVariant {
  return {
    id: String(price),
    product_id: 'phone',
    merchant_id: 'shop',
    price_override: price,
    attributes: { storage, ...extras },
    condition,
    stock_quantity: 0,
  };
}
function input(overrides: Partial<Input['product']> = {}): Input {
  return {
    baseUrl: 'https://ogabassey.com',
    storeSlug: 'ogabassey',
    merchant: {
      slug: 'ogabassey',
      business_name: 'Ogabassey',
      country: 'NG',
      is_published: true,
    } as Input['merchant'],
    product: {
      id: 'phone',
      name: 'Infinix Smart 20',
      slug: 'infinix-smart-20',
      brand: 'Infinix',
      category: 'Smartphones',
      categories: { name: 'Smartphones', slug: 'smartphones' },
      gtin: '',
      mpn: '',
      image: '',
      imageHint: '',
      imageLarge: '',
      description: '4G smartphone',
      stock: 0,
      manage_stock: false,
      inventory_tracking_policy: 'off',
      status: 'active',
      has_variants: true,
      meta_title: 'Infinix Smart 20 Price in Nigeria – 4GB, 64GB or 128GB',
      variants: [
        variant(160900, '128GB'),
        variant(160000, '64GB'),
        variant(160000, '64GB'),
      ],
      ...overrides,
    },
  };
}
describe('Ogabassey price pilot', () => {
  it('compares current storage options despite zero tracked units and duplicate colours', () => {
    const data = buildCategoryProductMetadata(input());
    expect(data.openGraph?.title).toContain(
      'Infinix Smart 20 Price in Nigeria – From ₦160,000'
    );
    expect(data.description).toContain('64GB');
    expect(data.description).toContain('128GB');
    expect(data.description).toContain('₦160,900');
    expect(data.twitter?.description).toBe(data.description);
    expect(data.robots).toMatchObject({ index: true });
  });
  it('compares prices at the same capacity across conditions', () => {
    const data = buildCategoryProductMetadata(
      input({
        name: 'Samsung Galaxy S21 Ultra',
        slug: 'samsung-galaxy-s21-ultra',
        meta_title: 'Samsung Galaxy S21 Ultra Price in Nigeria',
        variants: [
          variant(450000, '128GB', 'used'),
          variant(470000, '256GB', 'used'),
          variant(500000, '128GB', 'open_box'),
        ],
      })
    );
    expect(data.description).toMatch(/used.*450,000.*open.box.*500,000/i);
    expect(data.description).not.toContain('470,000');
  });
  it('keeps 4G and capacity clear for a single configuration', () => {
    const data = buildCategoryProductMetadata(
      input({
        name: 'Tecno Spark 50',
        slug: 'tecno-spark-50',
        meta_title: 'Tecno Spark 50 Price in Nigeria – 4G, 4GB RAM, 128GB',
        variants: [variant(210883.72, '128GB', 'new', { ram: '4GB' })],
      })
    );
    expect(data.openGraph?.title).toContain(
      'Tecno Spark 50 4G Price in Nigeria – ₦210,884'
    );
    expect(data.description).toContain('4GB RAM');
    expect(data.description).not.toContain('From');
  });
  it('qualifies eSIM prices and excludes Wi-Fi-only and unavailable variants', () => {
    const data = buildCategoryProductMetadata(
      input({
        name: 'iPhone 14',
        slug: 'iphone-14',
        meta_title: 'iPhone 14 Price in Nigeria | SIM & Wi-Fi Options',
        variants: [
          variant(300000, '128GB', 'used', { sim_type: 'Wi-Fi Only' }),
          {
            ...variant(400000, '128GB', 'used'),
            inventory_tracking_policy: 'deny',
            effective_policy: 'deny',
            available_units: 0,
          },
          variant(450000, '128GB', 'used', { sim_type: 'eSIM Only' }),
          variant(490000, '128GB', 'used', { sim_type: 'Physical + eSIM' }),
        ],
      })
    );
    expect(data.description).toMatch(/eSIM Only.*450,000.*Physical.*490,000/i);
    expect(data.openGraph?.title).toContain('₦450,000');
    expect(data.description).not.toMatch(/300,000|400,000/);
  });
  it('leaves control products, missing variant data and other merchants on the existing path', () => {
    const other = input();
    other.merchant.slug = 'other';
    for (const x of [
      other,
      input({ slug: 'other' }),
      input({ variants: [], price: 160000 }),
      input({ status: 'archived' }),
    ]) {
      expect(buildCategoryProductMetadata(x).openGraph?.title).toContain(
        '4GB, 64GB or 128GB'
      );
    }
  });

  it('fits the condition and SIM restriction for long Pro Max titles', () => {
    const data = buildCategoryProductMetadata(
      input({
        name: 'iPhone 15 Pro Max',
        slug: 'iphone-15-pro-max',
        meta_title: 'iPhone 15 Pro Max Price in Nigeria | 256GB to 1TB',
        variants: [
          variant(900000, '256GB', 'open_box', { sim_type: 'eSIM Only' }),
          variant(1000000, '256GB', 'open_box', {
            sim_type: 'Physical + eSIM',
          }),
        ],
      })
    );
    expect(data.openGraph?.title).toMatch(/Open box.*eSIM Only.*₦900,000/i);
    expect(String(data.openGraph?.title).length).toBeLessThanOrEqual(60);
  });
  it('describes a single used console without promising any accessories', () => {
    const data = buildCategoryProductMetadata(
      input({
        slug: 'used-ps4-console-slim-general',
        name: 'PS4 Console - Slim',
        condition: 'used',
        meta_title: 'UK Used PS4 Slim Price in Nigeria | PlayStation 4',
        variants: [
          {
            ...variant(246704.55, '', 'used'),
            attributes: { platform: 'PS4' },
          },
        ],
      })
    );
    expect(data.openGraph?.title).toContain(
      'Used PS4 Slim Price in Nigeria – ₦246,705'
    );
    expect(data.description).not.toContain('500GB');
  });
});
