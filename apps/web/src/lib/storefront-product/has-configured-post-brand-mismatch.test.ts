import { describe, expect, it } from 'vitest';
import type { PublishedClusterPost } from '@/lib/storefront-content/content-cluster-types';
import { expandConfiguredV2ApplicableBrands } from './expand-configured-v2-applicable-brands';
import { hasConfiguredPostBrandMismatch } from './has-configured-post-brand-mismatch';
import { resolveConfiguredProductBrandKeys } from './resolve-configured-product-brand-keys';

function makePost(
  overrides: Partial<PublishedClusterPost> & { slug: string; title: string }
): PublishedClusterPost {
  return {
    excerpt: null,
    category: 'Smartphones',
    tags: [],
    keywords: [],
    featured_image_url: null,
    published_at: '2026-06-01T00:00:00.000Z',
    reading_time_minutes: 5,
    ...overrides,
  };
}

describe('has-configured-post-brand-mismatch', () => {
  it('resolves explicit brand aliases and falls back to productName when brand matches merchant placeholder', () => {
    const merchantPlaceholder = resolveConfiguredProductBrandKeys(
      'smartphones',
      'Ogabassey',
      'iPhone 13 128GB',
      'Ogabassey'
    );
    expect(merchantPlaceholder.configuredProductBrands).toEqual(['apple']);
    expect(merchantPlaceholder.v2BrandKeys).toEqual(['apple']);

    const sonyPs5 = resolveConfiguredProductBrandKeys(
      'playstation-5',
      'Sony',
      'Sony PlayStation 5 Slim Console',
      'Ogabassey'
    );
    expect(sonyPs5.configuredProductBrands).toEqual(['playstation']);
    expect(sonyPs5.v2BrandKeys).toEqual(['sony', 'playstation']);
  });

  it('expands V2 applicable_brands aliases while preserving placeholder brand keys untouched', () => {
    const { brandAliases } = resolveConfiguredProductBrandKeys(
      'playstation-5',
      'Sony',
      'PS5 Slim'
    );

    expect(expandConfiguredV2ApplicableBrands(['sony'], brandAliases)).toEqual([
      'sony',
      'playstation',
    ]);
    expect(
      expandConfiguredV2ApplicableBrands(['generic'], brandAliases)
    ).toEqual(['generic']);
    expect(expandConfiguredV2ApplicableBrands([], brandAliases)).toEqual([]);
  });

  it('flags rival configured brands even when the excerpt mentions the PDP brand in passing, while allowing brand-neutral guides', () => {
    const pixelPostWithIphoneExcerpt = makePost({
      slug: 'pixel-6-review-in-2025-hits-misses-and-updates',
      title: 'Google Pixel 6 Review in 2025: Hits, Misses, and Updates',
      excerpt: 'How Google stacks up as an Android alternative to iPhone 13.',
    });
    expect(
      hasConfiguredPostBrandMismatch(
        pixelPostWithIphoneExcerpt,
        'smartphones',
        'Apple',
        'iPhone 13',
        'Ogabassey'
      )
    ).toBe(true);

    const neutralRoundup = makePost({
      slug: 'best-5g-smartphones-in-nigeria-2026',
      title: 'Best 5G Smartphones in Nigeria (2026 Buyer Guide)',
      excerpt: 'Top flagship and midrange phones compared.',
    });
    expect(
      hasConfiguredPostBrandMismatch(
        neutralRoundup,
        'smartphones',
        'Apple',
        'iPhone 13',
        'Ogabassey'
      )
    ).toBe(false);
  });
});

it('distinguishes Office software from Surface hardware on laptop guides', () => {
  const check = (title: string) =>
    hasConfiguredPostBrandMismatch(
      makePost({
        title,
        slug: title.toLowerCase().replaceAll(' ', '-'),
        category: 'Laptops',
        excerpt: 'Dell Latitude models',
      }),
      'laptops',
      'Dell',
      'Dell Latitude 5420'
    );
  expect(check('Best laptops for Microsoft Office')).toBe(false);
  expect(check('Microsoft Surface Laptop guide')).toBe(true);
});
