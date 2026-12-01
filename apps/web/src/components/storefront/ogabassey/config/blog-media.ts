/**
 * Shared image-weight configuration for OgaBassey blog LCP surfaces.
 *
 * The blog listing "featured story" hero and the blog post hero are both the
 * Largest Contentful Paint on their pages. DebugBear measured the listing hero
 * (1200px, q75) at ~4.9s loadDuration on Slow-4G, so a single low quality knob
 * governs every blog hero/card image to keep the transferred bytes small
 * without the visible artifacts a lower value would introduce at hero scale.
 *
 * This constant MUST stay in the `qualities` allowlist in `next.config.ts`
 * (currently [35, 50, 60, 70, 75, 80, 85, 90, 100]) — an off-list value makes
 * next/image throw at build.
 */
export const BLOG_HERO_IMAGE_QUALITY = 50;

/**
 * `sizes` for the blog post hero. It spans the article column with container
 * margins at every breakpoint (article container has px-6/px-8 and maxes out
 * at max-w-6xl = 1152px with md:px-12 = 1056px inner hero cap), so on mobile
 * (<768px) it takes `calc(100vw - 80px)` and tablet takes `calc(100vw - 112px)`
 * up to the 1056px desktop cap. On 390px mobile (2x DPR = 620 physical px),
 * this selects 640w instead of 828w, reducing mobile hero download bytes by 28%.
 * On 1x DPR desktop it selects 1080w instead of 1200w without visual artifacting.
 * Keep this aligned with the preload hint so the browser selects the same
 * responsive candidate it discovers early.
 */
export const BLOG_POST_HERO_IMAGE_SIZES =
  '(max-width: 768px) calc(100vw - 80px), (max-width: 1200px) calc(100vw - 112px), 1056px';

/**
 * Fallback preload width for the blog post hero. `sizes` still drives the
 * browser's final candidate selection via `imageSrcSet`; this only sets the
 * positional `href` React emits for the preload link.
 */
export const BLOG_POST_HERO_IMAGE_PRELOAD_WIDTH = 1200;

/**
 * Width bounds and intrinsic `16:9` dimensions for the blog post hero.
 *
 * Lower bound `384` trims unused sub-384w thumbnail rungs, while upper bound
 * `2048` retains `1440–2048w` candidates for Retina/2x DPR displays on the
 * `1056px` desktop slot (`~2112px`) and drops oversized `3840w` candidates.
 */
export const BLOG_POST_HERO_MIN_SRCSET_WIDTH = 384;
export const BLOG_POST_HERO_MAX_SRCSET_WIDTH = 2048;
export const BLOG_POST_HERO_IMAGE_WIDTH = 1200;
export const BLOG_POST_HERO_IMAGE_HEIGHT = 675;

/**
 * Responsive `sizes` for the blog listing featured-story hero.
 *
 * Matches the hero frame geometry (.ogabassey-blog-lcp-hero):
 * - Mobile (<768px): 1rem padding per side -> calc(100vw - 2rem)
 * - Tablet/Desktop (768px - 1440px): 1.5rem padding per side -> calc(100vw - 3rem)
 * - Desktop (>1440px): max-width container capped at 1400px
 *
 * On 390px mobile (3x DPR = 1074 physical px), this selects 1080w instead of
 * 1200w, reducing download bytes on Slow-4G without visible artifacting.
 */
export const BLOG_LISTING_FEATURED_IMAGE_SIZES =
  '(max-width: 767px) calc(100vw - 2rem), (max-width: 1440px) calc(100vw - 3rem), 1400px';

/** Fallback preload width for the blog listing featured-story hero. */
export const BLOG_LISTING_FEATURED_IMAGE_PRELOAD_WIDTH = 750;

/**
 * Width bounds for blog listing featured-story hero `srcSet` candidates.
 *
 * Lower bound `384` trims unused sub-384w thumbnail rungs, while upper bound
 * `1920` preserves high-DPR desktop/tablet sharpness for the `1400px` max
 * container in `BLOG_LISTING_FEATURED_IMAGE_SIZES` and drops oversized
 * 2048–3840w rungs from `<link rel="preload">` and `<picture>`.
 */
export const BLOG_LISTING_FEATURED_IMAGE_MIN_SRCSET_WIDTH = 384;
export const BLOG_LISTING_FEATURED_IMAGE_MAX_SRCSET_WIDTH = 1920;

/**
 * Responsive `sizes` for blog listing grid cards (1/2/3 columns inside the
 * `max-w-[1400px]` `px-4 md:px-6` container with `gap-8`):
 * - Mobile (<768px): 1 column -> `calc(100vw - 2rem)` (358px at 390px)
 * - Tablet (768px - 1023px): 2 columns -> `calc(50vw - 2.5rem)`
 * - Desktop (1024px - 1399px): 3 columns -> `33vw` (~304-429px)
 * - Wide desktop (>=1400px): capped by container -> `430px`
 */
export const BLOG_LISTING_CARD_IMAGE_SIZES =
  '(max-width: 767px) calc(100vw - 2rem), (max-width: 1023px) calc(50vw - 2.5rem), (max-width: 1399px) 33vw, 430px';

/**
 * Width bounds for blog listing grid card `srcSet` candidates.
 *
 * Matches the prewarmed `384 / 640 / 750` blog card buckets in
 * `ogabassey-image-prewarm-pairs.ts` so `390px DPR 3` phones and high-DPR
 * desktops do not fetch `1080w+` candidates for `h-64` (256px-tall) cards and
 * contend with the AVIF hero on Slow-4G.
 */
export const BLOG_LISTING_CARD_MIN_SRCSET_WIDTH = 384;
export const BLOG_LISTING_CARD_MAX_SRCSET_WIDTH = 750;

/**
 * Explicit intrinsic dimensions (`16:10` matching the card container aspect
 * and `750w` max card srcSet bucket) for `BlogPostCard` lazy `<img>` elements
 * so Chrome reserves layout height before CSS/images load and emits zero
 * missing-dimensions issues.
 */
export const BLOG_LISTING_CARD_IMAGE_WIDTH = 750;
export const BLOG_LISTING_CARD_IMAGE_HEIGHT = 469;

/**
 * Responsive `sizes`, width bounds (`384–750w`), and intrinsic `16:9`
 * dimensions for Related Articles cards rendered inside blog posts.
 */
export const BLOG_POST_RELATED_CARD_IMAGE_SIZES =
  '(max-width: 768px) 100vw, 33vw';
export const BLOG_POST_RELATED_CARD_MIN_SRCSET_WIDTH = 384;
export const BLOG_POST_RELATED_CARD_MAX_SRCSET_WIDTH = 750;
export const BLOG_POST_RELATED_CARD_IMAGE_WIDTH = 750;
export const BLOG_POST_RELATED_CARD_IMAGE_HEIGHT = 422;
