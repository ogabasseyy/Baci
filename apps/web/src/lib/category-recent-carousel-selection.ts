import {
  effectiveLaunchPins,
  LAUNCH_CAROUSEL_LIMIT,
  OGABASSEY_LAUNCH_PINS_SINCE,
  OGABASSEY_PINNED_LAUNCH_SLUGS,
  selectLaunchProducts,
} from '@baci/shared/storefront';
import { isExternalPlaceholderImageUrl } from '@/lib/image-utils';
import { preferFirstPartyCdnLeadItem } from '@/lib/prefer-first-party-cdn-lead-item';

// Normalized products carry `/placeholder.svg` (or `.png`) when no image was
// uploaded; imported ones may carry external placeholder-service URLs (which the
// image loader rewrites to the local placeholder). Treat both as missing so they
// don't fill prominent slots ahead of real product photos.
const PLACEHOLDER_IMAGE_PATTERN = /\/placeholder\.(svg|png)$/i;

export interface CategoryRecentCarouselProductInput {
  image?: string | null;
  images?: readonly (string | null | undefined)[] | null;
  created_at?: string | null;
  category?: string;
  category_slug?: string;
  categorySlug?: string;
  slug?: string;
}

export interface CategoryRecentCarouselSelectionItem<
  TProduct extends CategoryRecentCarouselProductInput,
> {
  imageUrl: string;
  product: TProduct;
}

interface CategoryLaunchCandidate<
  TProduct extends CategoryRecentCarouselProductInput,
> {
  created_at?: string | null;
  category?: string;
  category_slug?: string;
  imageUrl: string;
  product: TProduct;
  slug?: string;
}

/** Returns a trimmed, real image URL, or undefined for blank/placeholder ones. */
export function cleanUsableImage(
  src: string | null | undefined
): string | undefined {
  const trimmed = src?.trim();
  if (!trimmed) {
    return undefined;
  }
  // Drop any query/hash so a cache-busted placeholder (…/placeholder.svg?v=1)
  // still matches the end-anchored pattern.
  const pathOnly = trimmed.replace(/[?#].*$/, '');
  if (
    PLACEHOLDER_IMAGE_PATTERN.test(pathOnly) ||
    isExternalPlaceholderImageUrl(trimmed)
  ) {
    return undefined;
  }
  return trimmed;
}

/** Returns the first usable primary or gallery image URL for a product. */
export function usableImageUrl(
  product: Pick<CategoryRecentCarouselProductInput, 'image' | 'images'>
): string | undefined {
  // Scan the primary image and the full gallery for the first real upload — a
  // blank/placeholder primary must not hide a usable later entry.
  for (const candidate of [product.image, ...(product.images ?? [])]) {
    const clean = cleanUsableImage(candidate);
    if (clean) {
      return clean;
    }
  }
  return undefined;
}

/**
 * Shared client/server-safe selection pipeline for the category launch carousel
 * and its `<head>` LCP image preload: filters usable images, applies active launch
 * pins, enforces `LAUNCH_CAROUSEL_LIMIT`, and prioritizes first-party CDN media.
 */
export function selectCategoryRecentCarouselProducts<
  TProduct extends CategoryRecentCarouselProductInput,
>(
  products: readonly TProduct[]
): CategoryRecentCarouselSelectionItem<TProduct>[] {
  const candidates: CategoryLaunchCandidate<TProduct>[] = products.flatMap(
    (product) => {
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
    }
  );

  const launchPins = effectiveLaunchPins(
    candidates,
    OGABASSEY_PINNED_LAUNCH_SLUGS,
    OGABASSEY_LAUNCH_PINS_SINCE
  );

  return preferFirstPartyCdnLeadItem(
    selectLaunchProducts(candidates, {
      pinned: launchPins,
      limit: LAUNCH_CAROUSEL_LIMIT,
    }),
    (entry) => entry.imageUrl
  ).map(({ imageUrl, product }) => ({ imageUrl, product }));
}
