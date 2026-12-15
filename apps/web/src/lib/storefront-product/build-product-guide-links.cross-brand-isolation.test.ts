import { describe, expect, it } from 'vitest';
import { buildProductGuideLinks } from './build-product-guide-links';
import type { BuildProductSemanticModelInput } from './product-semantic-types';

function makePost(
  slug: string,
  title: string,
  category: string,
  tags: string[],
  excerpt: string | null = null
) {
  return {
    slug,
    title,
    excerpt,
    category,
    tags,
    keywords: ['buyer guide'],
    featured_image_url: null,
    published_at: '2026-06-01T00:00:00.000Z',
    reading_time_minutes: 5,
  };
}

function makeIphone13Input(
  overrides: Partial<BuildProductSemanticModelInput> = {}
): BuildProductSemanticModelInput {
  return {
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
    ...overrides,
  };
}

describe('buildProductGuideLinks — cross-brand fallback isolation', () => {
  it('never injects Google Pixel 6, Samsung Galaxy, Xiaomi/Redmi/Poco, Tecno, Infinix, or Itel fallback guides onto an iPhone 13 PDP', () => {
    const phone = (
      slug: string,
      title: string,
      tag: string,
      excerpt: string | null = null
    ) => makePost(slug, title, 'Smartphones', ['smartphones', tag], excerpt);

    const links = buildProductGuideLinks(
      makeIphone13Input({
        priorityGuidePostSlugs: [],
        guidePosts: [
          phone(
            'best-iphone-under-500000',
            'Best iPhone Under 500,000 Naira in Nigeria',
            'iphone'
          ),
          phone(
            'is-the-iphone-13-in-2025-review',
            'Is the iPhone 13 Worth Buying in Nigeria? Buyer Guide',
            'iphone 13'
          ),
          phone(
            'pixel-6-review-in-2025-hits-misses-and-updates',
            'Google Pixel 6 Buyer Guide: Hits, Misses & Camera Value',
            'pixel 6',
            'An affordable Android camera alternative to the iPhone.'
          ),
          phone(
            'samsung-galaxy-s24-buyer-guide',
            'Samsung Galaxy S24 Buyer Guide in Nigeria',
            'samsung'
          ),
          phone(
            'poco-x6-pro-buyer-guide',
            'Poco X6 Pro Gaming Phone Buyer Guide',
            'poco'
          ),
          phone(
            'redmi-note-13-pro-buyer-guide',
            'Redmi Note 13 Pro Buyer Guide',
            'redmi'
          ),
          phone(
            'tecno-camon-30-buyer-guide',
            'Tecno Camon 30 Premier Buyer Guide',
            'tecno'
          ),
          phone(
            'infinix-note-40-pro-buyer-guide',
            'Infinix Note 40 Pro Buyer Guide',
            'infinix'
          ),
          phone(
            'itel-s24-budget-buyer-guide',
            'Itel S24 Budget Smartphone Buyer Guide',
            'itel'
          ),
        ],
      })
    );

    expect(links.map((link) => link.href)).toEqual([
      'https://ogabassey.com/blog/is-the-iphone-13-in-2025-review',
      'https://ogabassey.com/blog/best-iphone-under-500000',
    ]);
  });

  it('still blocks competing smartphone guides when product.brand is missing or set to the merchant store name', () => {
    const pixel6 = makePost(
      'google-pixel-6-camera-buyer-guide',
      'Google Pixel 6 Camera Buyer Guide',
      'Smartphones',
      ['smartphones', 'google', 'pixel']
    );
    const neutral = makePost(
      'best-smartphones-in-nigeria-2026',
      'Best Smartphones in Nigeria (2026 Buyer Guide)',
      'Smartphones',
      ['smartphones']
    );

    for (const brand of [null, '', 'Unknown', 'Ogabassey']) {
      const links = buildProductGuideLinks(
        makeIphone13Input({
          currentProduct: {
            id: 'prod-iphone-13-uuid',
            slug: 'iphone-13',
            name: 'iPhone 13 128GB',
            price: 437_500,
            brand,
            category_slug: 'smartphones',
          },
          guidePosts: [pixel6, neutral],
        })
      );
      expect(links.map((link) => link.href)).toEqual([
        'https://ogabassey.com/blog/best-smartphones-in-nigeria-2026',
      ]);
    }
  });

  it('prevents cross-brand contamination across tablets, laptops, and gaming consoles', () => {
    expect(
      buildProductGuideLinks(
        makeIphone13Input({
          categorySlug: 'tablets',
          categoryName: 'Tablets',
          currentProduct: {
            id: 'prod-ipad-air',
            slug: 'ipad-air-m2',
            name: 'Apple iPad Air M2',
            price: 950_000,
            brand: 'Apple',
            category_slug: 'tablets',
          },
          guidePosts: [
            makePost(
              'pixel-tablet-guide',
              'Google Pixel Tablet Buyer Guide',
              'Tablets',
              ['tablets', 'pixel']
            ),
            makePost(
              'galaxy-tab-s9-guide',
              'Samsung Galaxy Tab S9 Buyer Guide',
              'Tablets',
              ['tablets', 'galaxy tab']
            ),
          ],
        })
      )
    ).toEqual([]);

    expect(
      buildProductGuideLinks(
        makeIphone13Input({
          categorySlug: 'laptops',
          categoryName: 'Laptops',
          currentProduct: {
            id: 'prod-macbook-air',
            slug: 'macbook-air-m3',
            name: 'MacBook Air M3',
            price: 1_650_000,
            brand: 'Apple',
            category_slug: 'laptops',
          },
          guidePosts: [
            makePost(
              'hp-elitebook-guide',
              'HP EliteBook 840 Buyer Guide',
              'Laptops',
              ['laptops', 'hp']
            ),
            makePost('dell-xps-guide', 'Dell XPS 13 Buyer Guide', 'Laptops', [
              'laptops',
              'dell',
            ]),
            makePost(
              'lenovo-thinkpad-guide',
              'Lenovo ThinkPad X1 Buyer Guide',
              'Laptops',
              ['laptops', 'lenovo']
            ),
          ],
        })
      )
    ).toEqual([]);

    expect(
      buildProductGuideLinks(
        makeIphone13Input({
          categorySlug: 'gaming',
          categoryName: 'Gaming',
          currentProduct: {
            id: 'prod-ps5-slim',
            slug: 'sony-ps5-slim',
            name: 'Sony PlayStation 5 Slim Console',
            price: 780_000,
            brand: 'Sony',
            category_slug: 'gaming',
          },
          guidePosts: [
            makePost(
              'xbox-series-x-guide',
              'Microsoft Xbox Series X Buyer Guide',
              'Gaming',
              ['gaming', 'xbox']
            ),
            makePost(
              'switch-oled-guide',
              'Nintendo Switch OLED Buyer Guide',
              'Gaming',
              ['gaming', 'switch']
            ),
          ],
        })
      )
    ).toEqual([]);
  });
});
