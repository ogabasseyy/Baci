import { describe, expect, it } from 'vitest';
import type { PublishedClusterPost } from '@/lib/storefront-content/content-cluster-types';
import { hasConfiguredPostBrandMismatch } from './has-configured-post-brand-mismatch';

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
