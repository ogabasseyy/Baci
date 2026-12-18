import type { BrandAuthorityEntry } from '@/lib/storefront-category/category-hub-types';
import {
  getCachedBrandAuthorityInventory,
  OPTIONAL_AUTHORITY_INVENTORY_MAX_PRODUCTS,
} from '@/lib/storefront-category/get-cached-brand-authority-inventory';
import { runBrandAuthorityReadWithCooldown } from '@/lib/storefront-category/run-brand-authority-read-with-cooldown';
import { createStorefrontPdpSemanticReadCooldown } from '@/lib/storefront-product/storefront-pdp-semantic-read-cooldown-store';

type BrandAuthorityInventory = Awaited<
  ReturnType<typeof getCachedBrandAuthorityInventory>
>;
const DESTINATION_INVENTORY_TIMEOUT_MS = 3_000;
export const articleBrandAuthorityReadCooldown =
  createStorefrontPdpSemanticReadCooldown();

/** Optional links fail closed; the shared reader owns scope, hydration and cache warming. */
export async function loadBrandAuthorityInventorySafely(args: {
  merchantId: string;
  categorySlug: string;
  entry: BrandAuthorityEntry;
  timeoutMs?: number;
}): Promise<BrandAuthorityInventory | null> {
  const scope = `${args.merchantId.trim()}:${args.categorySlug.trim().toLowerCase()}:${args.entry.brandKey}`;
  return await runBrandAuthorityReadWithCooldown({
    cooldown: articleBrandAuthorityReadCooldown,
    scope,
    timeoutMs: args.timeoutMs ?? DESTINATION_INVENTORY_TIMEOUT_MS,
    readInventory: () =>
      getCachedBrandAuthorityInventory(
        args.merchantId,
        args.categorySlug,
        args.entry,
        { maxProducts: OPTIONAL_AUTHORITY_INVENTORY_MAX_PRODUCTS }
      ),
    warningMessage: 'Failed to load brand authority inventory for hub check',
    warningContext: {
      categorySlug: args.categorySlug,
      merchantId: args.merchantId,
    },
  });
}
