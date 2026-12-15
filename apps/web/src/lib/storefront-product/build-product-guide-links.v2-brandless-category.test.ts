import { describe, expect, it } from 'vitest';
import { buildProductGuideLinks } from './build-product-guide-links';

describe('buildProductGuideLinks — brandless v2 category_guide guard', () => {
  it('excludes misclassified brandless v2 category_guide posts and priority legacy posts naming a competing brand', () => {
    const pixelPriorityLegacyGuide = {
      slug: 'pixel-6-camera-value-in-2026-buyer-guide',
      title: 'Pixel 6 Camera Value in 2026: Smartphone Buyer Guide',
      excerpt: 'Is Google Pixel 6 still worth buying in Nigeria?',
      category: 'Smartphones',
      tags: ['pixel 6', 'smartphones'],
      keywords: ['buyer guide'],
      featured_image_url: null,
      published_at: '2026-05-01T00:00:00.000Z',
      reading_time_minutes: 5,
    };
    const pixelMisclassifiedCategoryGuide = {
      ...pixelPriorityLegacyGuide,
      slug: 'google-pixel-6-camera-value-2026',
      guide_scope: 'category_guide' as const,
      guide_kind: 'buyer-guide' as const,
      cluster_category_slug: 'smartphones',
      applicable_brands: [],
      metadata_status: 'verified' as const,
      metadata_contract_version: 2,
      metadata_source_revision: 'rev-1',
    };

    const input: Parameters<typeof buildProductGuideLinks>[0] = {
      storeUrl: 'https://ogabassey.com',
      merchantBusinessName: 'Ogabassey',
      categorySlug: 'smartphones',
      categoryName: 'Smartphones',
      inventory: [],
      currentProduct: {
        id: 'iphone-13-id',
        slug: 'iphone-13',
        name: 'iPhone 13',
        price: 620_000,
        brand: 'Apple',
        condition: 'new',
        stock: 5,
        category_slug: 'smartphones',
        product_key_specs: {},
      },
      priorityGuidePostSlugs: [pixelPriorityLegacyGuide.slug],
      guidePosts: [pixelPriorityLegacyGuide, pixelMisclassifiedCategoryGuide],
    };

    expect(buildProductGuideLinks(input)).toEqual([]);
  });
});
