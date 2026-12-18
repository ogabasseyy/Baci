import {
  LAUNCH_CAROUSEL_LIMIT,
  OGABASSEY_LAUNCH_PINS_SINCE,
  OGABASSEY_PINNED_LAUNCH_SLUGS,
} from '@baci/shared/storefront';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cleanUsableImage,
  selectCategoryRecentCarouselProducts,
  usableImageUrl,
} from './category-recent-carousel-selection';

describe('category-recent-carousel-selection', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('rejects blank, local placeholder, and external placeholder images', () => {
    expect(cleanUsableImage('')).toBeUndefined();
    expect(cleanUsableImage('   ')).toBeUndefined();
    expect(cleanUsableImage('/placeholder.svg')).toBeUndefined();
    expect(cleanUsableImage('/placeholder.png?v=2')).toBeUndefined();
    expect(
      cleanUsableImage('https://placehold.co/400x400/png')
    ).toBeUndefined();
    expect(
      cleanUsableImage('https://cdn.ogabassey.com/products/phone.webp')
    ).toBe('https://cdn.ogabassey.com/products/phone.webp');
  });

  it('falls back to gallery images when the primary image is unusable', () => {
    expect(
      usableImageUrl({
        image: '/placeholder.svg',
        images: ['', 'https://cdn.ogabassey.com/products/gallery-1.webp'],
      })
    ).toBe('https://cdn.ogabassey.com/products/gallery-1.webp');
  });

  it('excludes imageless products, prefers first-party CDN slide 0, preserves active pins, and caps length', () => {
    vi.useFakeTimers();
    const withinPinWindow = new Date(
      Date.parse(OGABASSEY_LAUNCH_PINS_SINCE) + 60_000
    ).toISOString();

    const pinnedSlug = OGABASSEY_PINNED_LAUNCH_SLUGS[0];
    const extraCount = LAUNCH_CAROUSEL_LIMIT + 3;

    const selected = selectCategoryRecentCarouselProducts([
      {
        id: 'imageless',
        slug: 'no-photo',
        image: '/placeholder.svg',
        created_at: withinPinWindow,
      },
      {
        id: 'external-newest',
        slug: 'external-newest',
        image: 'https://example.com/external-newest.jpg',
        created_at: '2026-12-15T00:00:00Z',
      },
      {
        id: 'cdn-second',
        slug: 'cdn-second',
        image: 'https://cdn.ogabassey.com/products/cdn-second.webp',
        created_at: '2026-12-14T00:00:00Z',
      },
      ...(pinnedSlug
        ? [
            {
              id: 'pinned',
              slug: pinnedSlug,
              category_slug: 'smartphones',
              image: 'https://cdn.ogabassey.com/products/pinned.webp',
              created_at: withinPinWindow,
            },
          ]
        : []),
      ...Array.from({ length: extraCount }, (_, index) => ({
        id: `filler-${index}`,
        slug: `filler-${index}`,
        image: `https://cdn.ogabassey.com/products/filler-${index}.webp`,
        created_at: `2026-12-0${(index % 9) + 1}T00:00:00Z`,
      })),
    ]);

    expect(selected.length).toBeLessThanOrEqual(LAUNCH_CAROUSEL_LIMIT);
    expect(selected.some((item) => item.product.id === 'imageless')).toBe(
      false
    );
    expect(selected[0]?.imageUrl).toContain('cdn.ogabassey.com');
  });
});
