import type { GoogleFeedInventoryOverlay } from './apply-google-feed-inventory-overlay';
import type { FeedProduct } from './feed-types';

export function findGoogleFeedProductsNeedingDeltaOverlay(
  products: readonly FeedProduct[],
  overlay: GoogleFeedInventoryOverlay
): string[] {
  return products
    .filter((product) => {
      const productKey = product.id.toLowerCase();
      const entry = overlay.products[productKey];
      if (!entry) return true;
      if (
        product.updated_at &&
        entry.updatedAt &&
        product.updated_at !== entry.updatedAt
      ) {
        return true;
      }
      if (
        product.status != null &&
        entry.status != null &&
        product.status.trim().toLowerCase() !==
          entry.status.trim().toLowerCase()
      ) {
        return true;
      }
      return Boolean(
        product.variants?.some(
          (v) => !overlay.variants[`${productKey}:${v.id.toLowerCase()}`]
        )
      );
    })
    .map((product) => product.id);
}
