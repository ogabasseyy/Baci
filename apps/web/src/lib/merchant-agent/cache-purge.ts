import { scheduleNewProductCaches } from '@/app/api/products/schedule-new-product-caches';

export interface MerchantAgentProductCachePurgeInput {
  merchantId: string;
  merchantSlug: string;
  productId: string;
  slug: string | null | undefined;
  name: string;
  category?: string | null;
  images?: Record<string, unknown>[];
}

/**
 * Reissues idempotent origin cache tag invalidation (`revalidateProductSlugs` +
 * `revalidateProducts`) and edge purge (`scheduleStorefrontProductPurge`).
 * Called on BOTH initial execution (`created` / `executed`) AND replay
 * (`replay` / `replayed`) so a crash between DB commit and cache purge heals on retry.
 */
export function reissueMerchantAgentProductCachePurge(
  input: MerchantAgentProductCachePurgeInput
): void {
  scheduleNewProductCaches({
    merchantId: input.merchantId,
    merchantSlug: input.merchantSlug || undefined,
    productId: input.productId,
    slug: input.slug?.trim() || input.productId,
    name: input.name,
    category: input.category ?? null,
    images: input.images ?? [],
  });
}
