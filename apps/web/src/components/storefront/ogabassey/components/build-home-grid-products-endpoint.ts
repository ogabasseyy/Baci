const VALID_UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const MAX_STOREFRONT_PRODUCTS_LIMIT = 50;

export type HomeGridProductSort = 'newest' | 'price-desc';

export interface BuildHomeGridProductsEndpointParams {
  ids?: readonly string[];
  limit: number;
  merchantId?: string;
  sort?: HomeGridProductSort;
  storeSlug?: string;
}

/**
 * Resolves the public storefront products endpoint for homepage Load More.
 * Uses exact `ids` lookups when supplied for a UUID merchant so remote paging
 * preserves the SSR home-feed order and retains active imageless products.
 * Non-UUID/slug-only callers intentionally fall back to `/api/storefront/<slug>/products`
 * with `limit` + `compact` only, because the slug route does not accept `ids` or `sort`.
 */
export function buildHomeGridProductsEndpoint({
  ids,
  limit,
  merchantId,
  sort,
  storeSlug,
}: BuildHomeGridProductsEndpointParams): string | null {
  const trimmedMerchantId = merchantId?.trim();
  if (trimmedMerchantId && VALID_UUID_PATTERN.test(trimmedMerchantId)) {
    const cleanIds = ids?.map((id) => id.trim()).filter(Boolean) ?? [];
    if (cleanIds.length > 0) {
      const params = new URLSearchParams({
        compact: 'true',
        merchant_id: trimmedMerchantId,
        ids: cleanIds.slice(0, MAX_STOREFRONT_PRODUCTS_LIMIT).join(','),
      });
      return `/api/storefront/products?${params.toString()}`;
    }

    const boundedLimit = Math.min(
      MAX_STOREFRONT_PRODUCTS_LIMIT,
      Math.max(1, Math.round(limit))
    );
    const params = new URLSearchParams({
      limit: String(boundedLimit),
      compact: 'true',
      ...(sort ? { sort } : {}),
      merchant_id: trimmedMerchantId,
    });
    return `/api/storefront/products?${params.toString()}`;
  }

  const trimmedSlug = storeSlug?.trim();
  if (trimmedSlug) {
    const boundedLimit = Math.min(
      MAX_STOREFRONT_PRODUCTS_LIMIT,
      Math.max(1, Math.round(limit))
    );
    const params = new URLSearchParams({
      limit: String(boundedLimit),
      compact: 'true',
    });
    return `/api/storefront/${encodeURIComponent(trimmedSlug)}/products?${params.toString()}`;
  }

  return null;
}
