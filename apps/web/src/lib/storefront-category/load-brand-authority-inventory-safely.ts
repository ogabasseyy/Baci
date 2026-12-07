import { createStorefrontReadDeadline } from '@/lib/create-storefront-read-deadline';
import { isExpectedBrandAuthorityInventoryRejection } from '@/lib/storefront-category/brand-authority-inventory-rejection';
import type { BrandAuthorityEntry } from '@/lib/storefront-category/category-hub-types';
import {
  getCachedBrandAuthorityInventory,
  OPTIONAL_AUTHORITY_INVENTORY_MAX_PRODUCTS,
} from '@/lib/storefront-category/get-cached-brand-authority-inventory';

type BrandAuthorityInventory = Awaited<
  ReturnType<typeof getCachedBrandAuthorityInventory>
>;
const DESTINATION_INVENTORY_TIMEOUT_MS = 3_000;

/** Optional links fail closed; the shared reader owns scope, hydration and cache warming. */
export async function loadBrandAuthorityInventorySafely(args: {
  merchantId: string;
  categorySlug: string;
  entry: BrandAuthorityEntry;
  timeoutMs?: number;
}): Promise<BrandAuthorityInventory | null> {
  const effectiveTimeoutMs = args.timeoutMs ?? DESTINATION_INVENTORY_TIMEOUT_MS;
  let deadline: ReturnType<typeof createStorefrontReadDeadline> | null = null;

  try {
    if (!Number.isFinite(effectiveTimeoutMs) || effectiveTimeoutMs <= 0) {
      throw new Error('Invalid brand authority inventory budget');
    }
    const inventoryPromise = getCachedBrandAuthorityInventory(
      args.merchantId,
      args.categorySlug,
      args.entry,
      { maxProducts: OPTIONAL_AUTHORITY_INVENTORY_MAX_PRODUCTS }
    );
    inventoryPromise.catch(() => {
      // Prevent unhandled rejections if the outer deadline settles first.
    });
    deadline = createStorefrontReadDeadline(effectiveTimeoutMs);
    return await Promise.race([inventoryPromise, deadline.promise]);
  } catch (error) {
    if (!isExpectedBrandAuthorityInventoryRejection(error)) {
      console.warn('Failed to load brand authority inventory for hub check', {
        categorySlug: args.categorySlug,
        merchantId: args.merchantId,
        error,
      });
    }
    return null;
  } finally {
    deadline?.cleanup();
  }
}
