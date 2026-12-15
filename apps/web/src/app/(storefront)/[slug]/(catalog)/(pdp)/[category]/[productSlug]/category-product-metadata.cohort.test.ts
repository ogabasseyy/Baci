import { describe, expect, it } from 'vitest';
import { buildCategoryProductMetadata } from './category-product-metadata';

type Input = Parameters<typeof buildCategoryProductMetadata>[0];
function input(overrides: Partial<Input['product']> = {}): Input {
  return {
    baseUrl: 'https://ogabassey.com',
    storeSlug: 'ogabassey',
    merchant: {
      slug: 'ogabassey',
      country: 'NG',
      business_name: 'Ogabassey',
      is_published: true,
    } as Input['merchant'],
    product: {
      id: '7a451457-1e55-4e42-ae5e-dc6d261e154b',
      brand: 'Apple',
      name: 'Apple AirTag 4 Pack',
      slug: 'apple-airtag-4-pack',
      category: 'Accessories',
      categories: { name: 'Accessories', slug: 'accessories' },
      meta_title: 'Apple AirTag 4 Pack Price in Nigeria – 1st & 2nd Gen',
      gtin: '',
      mpn: '',
      image: '',
      imageHint: '',
      imageLarge: '',
      stock: 0,
      manage_stock: false,
      inventory_tracking_policy: 'off',
      status: 'active',
      description: 'Apple AirTag 4 Pack',
      price: 155000,
      has_variants: true,
      min_variant_price: 155000,
      max_variant_price: 210000,
      ...overrides,
    },
  };
}
describe('approved Ogabassey price titles', () => {
  it('uses live offers for search and sharing while leaving all other metadata intact', () => {
    const a = input();
    const result = buildCategoryProductMetadata(a);
    const title = 'Apple AirTag 4 Pack, 1st & 2nd Gen – From ₦155,000';
    expect(result.title).toEqual({ absolute: title });
    expect(result.openGraph?.title).toBe(title);
    expect(result.twitter?.title).toBe(title);
    const other = buildCategoryProductMetadata(input({ id: 'not-in-rollout' }));
    expect(result.description).toEqual(other.description);
    expect(result.alternates).toEqual(other.alternates);
    expect(result.robots).toEqual(other.robots);
    const changed = buildCategoryProductMetadata(
      input({
        price: 167500.65,
        min_variant_price: 167500.65,
        max_variant_price: 167500.65,
      })
    );
    expect(changed.title).toEqual({
      absolute: 'Apple AirTag 4 Pack, 1st & 2nd Gen – ₦167,501',
    });
  });
  it('uses generated copy if there is no editorial title', () => {
    expect(
      buildCategoryProductMetadata(
        input({
          id: '956f7a72-1341-44a8-ba83-fd7e41999618',
          name: 'Blue Gate 653 / 650VA Line Interactive UPS',
          slug: 'blue-gate-653-650va-line-interactive-ups',
          meta_title: undefined,
          brand: 'Blue Gate',
          price: 50000,
          min_variant_price: undefined,
          max_variant_price: undefined,
          has_variants: false,
        })
      ).title
    ).toEqual({
      absolute: 'Blue Gate 653 / 650VA Line Interactive UPS – ₦50,000',
    });
  });
  it('keeps other hosts, merchants, selected offers, archived products and controls on the original path', () => {
    const a = input();
    for (const sample of [
      { ...a, baseUrl: 'https://example.com' },
      { ...a, merchant: { ...a.merchant, slug: 'other' } },
      { ...a, searchParams: { condition: 'used' } },
      input({ status: 'archived' }),
      input({ id: '84123640-86fe-4527-8cbd-74ac58502caa' }),
      input({ id: 'unrelated' }),
    ]) {
      expect(buildCategoryProductMetadata(sample).title).toEqual({
        absolute: a.product.meta_title,
      });
    }
  });
});
