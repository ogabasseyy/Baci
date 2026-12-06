import { isExternalPlaceholderImageUrl } from '@/lib/image-utils';
import type { Product } from '../types';

// Normalized products carry `/placeholder.svg` (or `.png`) when no image was
// uploaded; imported ones may carry external placeholder-service URLs (which the
// image loader rewrites to the local placeholder). Treat both as missing so they
// don't fill prominent slots ahead of real product photos.
const PLACEHOLDER_IMAGE_PATTERN = /\/placeholder\.(svg|png)$/i;

/** Returns a trimmed, real image URL, or undefined for blank/placeholder ones. */
export function cleanUsableImage(src: string | null | undefined): string | undefined {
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

export function usableImageUrl(product: Product): string | undefined {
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

export function hasCategoryRecentCarouselImage(
  products: readonly Product[],
  categoryImage?: string | null
): boolean {
  return Boolean(cleanUsableImage(categoryImage)) || products.some(usableImageUrl);
}
