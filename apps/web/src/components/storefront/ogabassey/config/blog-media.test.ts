import { describe, expect, it } from 'vitest';
import {
  BLOG_HERO_IMAGE_QUALITY,
  BLOG_LISTING_CARD_IMAGE_HEIGHT,
  BLOG_LISTING_CARD_IMAGE_SIZES,
  BLOG_LISTING_CARD_IMAGE_WIDTH,
  BLOG_LISTING_CARD_MAX_SRCSET_WIDTH,
  BLOG_LISTING_CARD_MIN_SRCSET_WIDTH,
  BLOG_LISTING_FEATURED_IMAGE_MAX_SRCSET_WIDTH,
  BLOG_LISTING_FEATURED_IMAGE_MIN_SRCSET_WIDTH,
  BLOG_LISTING_FEATURED_IMAGE_PRELOAD_WIDTH,
  BLOG_LISTING_FEATURED_IMAGE_SIZES,
  BLOG_POST_HERO_IMAGE_HEIGHT,
  BLOG_POST_HERO_IMAGE_PRELOAD_WIDTH,
  BLOG_POST_HERO_IMAGE_SIZES,
  BLOG_POST_HERO_IMAGE_WIDTH,
  BLOG_POST_HERO_MAX_SRCSET_WIDTH,
  BLOG_POST_HERO_MIN_SRCSET_WIDTH,
  BLOG_POST_RELATED_CARD_IMAGE_HEIGHT,
  BLOG_POST_RELATED_CARD_IMAGE_SIZES,
  BLOG_POST_RELATED_CARD_IMAGE_WIDTH,
  BLOG_POST_RELATED_CARD_MAX_SRCSET_WIDTH,
  BLOG_POST_RELATED_CARD_MIN_SRCSET_WIDTH,
} from './blog-media';

// The `qualities` allowlist next/image validates against at build time. Source of
// truth: `images.qualities` in apps/web/next.config.ts — keep this array in sync
// with it (importing next.config.ts into Vitest is fragile, so it is mirrored).
const NEXT_IMAGE_QUALITIES = [35, 50, 60, 70, 75, 80, 85, 90, 100];
const NEXT_DEVICE_SIZES = [640, 750, 828, 1080, 1200, 1440, 1920, 2048, 3840];

function pickCandidateWidth(physicalPx: number, widths = NEXT_DEVICE_SIZES) {
  return widths.find((w) => w >= physicalPx) ?? widths[widths.length - 1];
}

describe('blog media config', () => {
  it('pins the shared blog hero quality to a lighter-than-default value', () => {
    // Default next/image quality is 75; the shared blog quality matches PDP
    // (q=35) to keep mobile Slow-4G hero AVIF bytes under ~15 KB.
    expect(BLOG_HERO_IMAGE_QUALITY).toBe(35);
    expect(BLOG_HERO_IMAGE_QUALITY).toBeLessThan(75);
  });

  it('keeps the shared quality inside the next/image qualities allowlist', () => {
    // An off-list quality makes next/image throw at build, so guard it here.
    expect(NEXT_IMAGE_QUALITIES).toContain(BLOG_HERO_IMAGE_QUALITY);
  });

  it('exposes responsive sizes, intrinsic 16:9 dimensions, and 384-2048w bounds for the blog post hero', () => {
    expect(BLOG_POST_HERO_IMAGE_SIZES).toContain('(max-width: 767px) 250px');
    expect(BLOG_POST_HERO_IMAGE_SIZES).toContain('1056px');
    expect(pickCandidateWidth(250 * 3)).toBe(750);
    expect(BLOG_POST_HERO_IMAGE_PRELOAD_WIDTH).toBe(750);
    expect(BLOG_POST_HERO_MIN_SRCSET_WIDTH).toBe(384);
    expect(BLOG_POST_HERO_MAX_SRCSET_WIDTH).toBe(2048);
    expect(BLOG_POST_HERO_IMAGE_WIDTH).toBe(1200);
    expect(BLOG_POST_HERO_IMAGE_HEIGHT).toBe(675);

    const boundedPostHeroWidths = NEXT_DEVICE_SIZES.filter(
      (width) =>
        width >= BLOG_POST_HERO_MIN_SRCSET_WIDTH &&
        width <= BLOG_POST_HERO_MAX_SRCSET_WIDTH
    );
    expect(boundedPostHeroWidths).toEqual([
      640, 750, 828, 1080, 1200, 1440, 1920, 2048,
    ]);
    expect(pickCandidateWidth(1056 * 2, [384, ...boundedPostHeroWidths])).toBe(
      2048
    );
  });

  it('caps blog post related-article cards to 384-750w with 16:9 dimensions', () => {
    expect(BLOG_POST_RELATED_CARD_IMAGE_SIZES).toBe(
      '(max-width: 768px) 100vw, 33vw'
    );
    expect(BLOG_POST_RELATED_CARD_MIN_SRCSET_WIDTH).toBe(384);
    expect(BLOG_POST_RELATED_CARD_MAX_SRCSET_WIDTH).toBe(750);
    expect(BLOG_POST_RELATED_CARD_IMAGE_WIDTH).toBe(750);
    expect(BLOG_POST_RELATED_CARD_IMAGE_HEIGHT).toBe(422);
  });

  it('caps listing hero mobile sizes to 640w at <=480px and 750w at 481-767px without capping desktop sharpness', () => {
    expect(BLOG_LISTING_FEATURED_IMAGE_SIZES).toBe(
      '(max-width: 480px) 213px, (max-width: 767px) 250px, (max-width: 1440px) calc(100vw - 3rem), 1400px'
    );
    expect(BLOG_LISTING_FEATURED_IMAGE_PRELOAD_WIDTH).toBe(640);

    // Small phones (<=480px): 213px * 3 DPR = 639px -> 640w (~1.79x effective DPR on 358px)
    expect(pickCandidateWidth(213 * 3)).toBe(640);
    // Larger mobile/phablet (481-767px): 250px * 3 DPR = 750px -> 750w
    expect(pickCandidateWidth(250 * 3)).toBe(750);
    // Desktop (>1440px) preserves 1400px container width (1440w at 1x, 1920w+ at high DPR)
    expect(pickCandidateWidth(1400)).toBe(1440);
  });

  it('caps listing featured hero srcSet width bounds to 384-1920w', () => {
    expect(BLOG_LISTING_FEATURED_IMAGE_MIN_SRCSET_WIDTH).toBe(384);
    expect(BLOG_LISTING_FEATURED_IMAGE_MAX_SRCSET_WIDTH).toBe(1920);

    const boundedHeroWidths = NEXT_DEVICE_SIZES.filter(
      (width) =>
        width >= BLOG_LISTING_FEATURED_IMAGE_MIN_SRCSET_WIDTH &&
        width <= BLOG_LISTING_FEATURED_IMAGE_MAX_SRCSET_WIDTH
    );
    expect(boundedHeroWidths).toEqual([640, 750, 828, 1080, 1200, 1440, 1920]);
    expect(pickCandidateWidth(1400, [384, ...boundedHeroWidths])).toBe(1440);
    expect(pickCandidateWidth(2800, [384, ...boundedHeroWidths])).toBe(1920);
  });

  it('caps listing card sizes and srcSet width bounds to 384-750w', () => {
    expect(BLOG_LISTING_CARD_IMAGE_SIZES).toBe(
      '(max-width: 767px) calc(100vw - 2rem), (max-width: 1023px) calc(50vw - 2.5rem), (max-width: 1399px) 33vw, 430px'
    );
    expect(BLOG_LISTING_CARD_MIN_SRCSET_WIDTH).toBe(384);
    expect(BLOG_LISTING_CARD_MAX_SRCSET_WIDTH).toBe(750);
    expect(BLOG_LISTING_CARD_IMAGE_WIDTH).toBe(750);
    expect(BLOG_LISTING_CARD_IMAGE_HEIGHT).toBe(469);

    const cardWidths = [384, 640, 750];
    expect(pickCandidateWidth((390 - 32) * 3, cardWidths)).toBe(750);
    expect(pickCandidateWidth(430, cardWidths)).toBe(640);
  });
});
