import { describe, expect, it } from 'vitest';
import { buildProductGuideLinks } from './build-product-guide-links';

describe('buildProductGuideLinks — V2 subject_ and category_id matching on iPhone 13 PDP', () => {
  it('matches V2 subject_primary, subject_comparison, and subject_product_support guides by currentProduct.id and brand_family_guide by category_id', () => {
    const baseV2 = {
      excerpt: 'Verified V2 guide',
      category: 'Smartphones',
      tags: [] as string[],
      keywords: [] as string[],
      featured_image_url: null,
      published_at: '2026-06-10T00:00:00.000Z',
      reading_time_minutes: 6,
      metadata_status: 'verified' as const,
      metadata_contract_version: 2,
      metadata_source_revision: 'rev-iphone13-1',
    };

    const links = buildProductGuideLinks({
      storeUrl: 'https://ogabassey.com',
      merchantBusinessName: 'Ogabassey',
      categorySlug: 'smartphones',
      categoryName: 'Smartphones',
      currentProduct: {
        id: 'prod-iphone-13-uuid',
        slug: 'iphone-13',
        name: 'iPhone 13',
        price: 437_500,
        brand: 'Apple',
        condition: 'used',
        stock: 6,
        category_id: 'cat-smartphones-uuid',
        category_slug: 'smartphones',
        product_key_specs: {},
      },
      inventory: [],
      guidePosts: [
        {
          ...baseV2,
          slug: 'pixel-6-specific-guide',
          title: 'Google Pixel 6 Specific Guide',
          guide_scope: 'product_specific' as const,
          guide_kind: 'buyer-guide' as const,
          subjects: [
            { productId: 'prod-pixel-6-uuid', subjectRole: 'primary' as const },
          ],
        },
        {
          ...baseV2,
          slug: 'best-apple-iphones-nigeria',
          title: 'Best Apple iPhones in Nigeria',
          guide_scope: 'brand_family_guide' as const,
          guide_kind: 'best-in-nigeria' as const,
          cluster_category_id: 'cat-smartphones-uuid',
          applicable_brands: ['apple'],
        },
        {
          ...baseV2,
          slug: 'iphone-13-long-term-buyer-guide',
          title: 'iPhone 13 Long-Term Buyer Guide',
          guide_scope: 'product_specific' as const,
          guide_kind: 'buyer-guide' as const,
          subjects: [
            {
              productId: 'prod-iphone-13-uuid',
              subjectRole: 'primary' as const,
            },
          ],
        },
        {
          ...baseV2,
          slug: 'iphone-13-vs-iphone-14-comparison',
          title: 'iPhone 13 vs iPhone 14: Which Should You Buy?',
          guide_scope: 'model_comparison' as const,
          guide_kind: 'decision-support' as const,
          subjects: [
            {
              productId: 'prod-iphone-13-uuid',
              subjectRole: 'comparison' as const,
            },
          ],
        },
        {
          ...baseV2,
          slug: 'iphone-13-battery-drain-troubleshooting',
          title: 'iPhone 13 Battery Drain Troubleshooting',
          guide_scope: 'troubleshooting' as const,
          guide_kind: 'troubleshooting' as const,
          subjects: [
            {
              productId: 'prod-iphone-13-uuid',
              subjectRole: 'product_support' as const,
            },
          ],
        },
      ],
    });

    expect(links.map((link) => link.href)).toEqual([
      'https://ogabassey.com/blog/iphone-13-long-term-buyer-guide',
      'https://ogabassey.com/blog/iphone-13-vs-iphone-14-comparison',
      'https://ogabassey.com/blog/iphone-13-battery-drain-troubleshooting',
    ]);
  });
});
