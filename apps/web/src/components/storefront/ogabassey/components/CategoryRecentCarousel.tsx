'use client';

import {
  effectiveLaunchPins,
  LAUNCH_CAROUSEL_LIMIT,
  OGABASSEY_LAUNCH_PINS_SINCE,
  OGABASSEY_PINNED_LAUNCH_SLUGS,
  selectLaunchProducts,
} from '@baci/shared/storefront';
import { CdnFormatImage } from '@/components/storefront/cdn-format-image';
import { useMerchantSafe } from '@/hooks/use-merchant-client';
import { preferFirstPartyCdnLeadItem } from '@/lib/prefer-first-party-cdn-lead-item';
import { getProductUrl } from '@/lib/product-url';
import {
  AD_CONFIG,
  CATEGORY_CAROUSEL_AD_BOOT_DELAY_MS,
} from '../config/ads';
import type { Product } from '../types';
import { cleanUsableImage, usableImageUrl } from './category-recent-carousel-images';
import { DeferredAdUnit } from './deferred-ad-unit';
import { useDeferredActivation } from './deferred-shell-feature';
import {
  LaunchCarousel,
  type LaunchProductSlide,
  type LaunchSlide,
} from './LaunchCarousel';

const RECENT_SLIDE_LIMIT = LAUNCH_CAROUSEL_LIMIT;

// The configured in-feed banner placement for the carousel ad slide.
const AD_PLACEMENT = 'CATEGORY_CAROUSEL_BANNER' as const;

interface CategoryRecentCarouselProps {
  /** Category products, newest-first (the category query orders by created_at
   *  descending), so the first slides are the most recently added. */
  products: Product[];
  categoryName: string;
  /** Category artwork, used as a banner fallback when no products have images. */
  categoryImage?: string | null;
  prioritizeLeadImage?: boolean;
  preloadLeadImage?: boolean;
}

/**
 * Category banner carousel — the product-driven replacement for the static promo
 * banner. It surfaces the most recently-added products in the category as an
 * auto-scrolling carousel by reusing the home `LaunchCarousel` (single slide per
 * view, swipe, autoplay with pause/reduced-motion, lazy images, progress bars).
 * Each slide deep-links to its PDP, so the markup stays crawlable. When no
 * product has a usable image it falls back to the category artwork (preserving
 * the legacy banner behaviour) and otherwise renders nothing.
 */
interface CategoryLaunchCandidate {
  created_at?: string | null;
  category?: string;
  category_slug?: string;
  imageUrl: string;
  product: Product;
  slug?: string;
}

export function CategoryRecentCarousel({
  categoryName,
  categoryImage,
  prioritizeLeadImage = true,
  preloadLeadImage = prioritizeLeadImage,
  products,
}: CategoryRecentCarouselProps) {
  const merchant = useMerchantSafe();
  const basePath = merchant?.basePath || '';

  const candidates: CategoryLaunchCandidate[] = products.flatMap((product) => {
    const imageUrl = usableImageUrl(product);
    if (!imageUrl) {
      return [];
    }
    return [
      {
        created_at: product.created_at,
        category: product.category,
        category_slug: product.category_slug ?? product.categorySlug,
        imageUrl,
        product,
        slug: product.slug,
      },
    ];
  });

  const launchPins = effectiveLaunchPins(
    candidates,
    OGABASSEY_PINNED_LAUNCH_SLUGS,
    OGABASSEY_LAUNCH_PINS_SINCE
  );

  const productSlides: LaunchProductSlide[] = preferFirstPartyCdnLeadItem(
    selectLaunchProducts(candidates, {
      pinned: launchPins,
      limit: RECENT_SLIDE_LIMIT,
    }),
    (entry) => entry.imageUrl
  ).map(({ product, imageUrl }) => ({
    kind: 'product',
    id: String(product.id),
    name: product.name,
    priceLabel: product.price,
    // Raw path; LaunchCarousel applies asRoute() at the link.
    href: `${basePath}${getProductUrl({ ...product, id: String(product.id) })}`,
    imageUrl,
    imageAlt: product.name,
    ctaLabel: 'Shop now',
  }));

  const isAdActivated = useDeferredActivation({
    activateOnIdle: false,
    activateOnInteraction: true,
    activateOnScroll: true,
    enabled: productSlides.length > 0 && Boolean(AD_CONFIG[AD_PLACEMENT]),
    timeoutMs: 0,
  });

  if (productSlides.length === 0) {
    // Fall back to the category artwork banner (legacy behaviour) if present.
    const fallbackImage = cleanUsableImage(categoryImage);
    if (!fallbackImage) {
      return null;
    }
    return (
      <section className="mx-auto mb-4 px-4 md:px-6">
        <div className="relative h-52 w-full overflow-hidden rounded-xl border border-store-border bg-store-background shadow-sm md:h-60 lg:h-64">
          <CdnFormatImage
            src={fallbackImage}
            alt={categoryName}
            fill
            sizes="100vw"
            className="object-cover"
            loading="eager"
            fetchPriority={prioritizeLeadImage ? 'high' : undefined}
            preload={preloadLeadImage}
          />
        </div>
      </section>
    );
  }

  // Surface the in-feed banner ad as the second slide (right after the lead
  // product), but omit it from `slides` until first interaction or scroll so
  // passive `LaunchCarousel` autoplay never rotates onto a blank placeholder.
  // Once activated, DeferredAdUnit loads `./AdUnit` immediately while keeping
  // GPT code-split out of initial JS.
  const adSlide: LaunchSlide | null =
    isAdActivated && AD_CONFIG[AD_PLACEMENT]
      ? {
          kind: 'ad',
          id: 'category-recent-ad',
          content: (
            <DeferredAdUnit
              bootDelayMs={CATEGORY_CAROUSEL_AD_BOOT_DELAY_MS}
              loadStrategy="immediate"
              placementKey={AD_PLACEMENT}
              // Interaction/scroll gating is enforced by outer `useDeferredActivation` (`timeoutMs: 0`);
              // once mounted, `timeoutMs={1}` boots GPT without requiring a second interaction.
              timeoutMs={1}
            />
          ),
        }
      : null;

  const slides: LaunchSlide[] = adSlide
    ? productSlides.flatMap((slide, index) =>
        index === 0 ? [slide, adSlide] : [slide]
      )
    : productSlides;

  return (
    // Layout wrapper only (no aria-label, so it isn't a second landmark); the
    // LaunchCarousel region below carries the accessible name.
    <section className="mx-auto mb-4 px-4 md:px-6">
      <LaunchCarousel
        preloadFirstSlide={preloadLeadImage}
        prioritizeFirstSlide={prioritizeLeadImage}
        regionLabel={`Just in: ${categoryName}`}
        slides={slides}
      />
    </section>
  );
}
