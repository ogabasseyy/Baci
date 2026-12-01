import { prioritizeSmartphoneProducts } from '@baci/shared/storefront/prioritize-smartphone-products';
import type { CurrencyConfig } from '@/lib/currency';
import {
  DEFAULT_HOME_FEED_CURRENCY,
  type HomeProductCardSource,
  mapHomeProductCards,
} from '../map-home-product-card';
import type { Product } from '../types';

const VALID_UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_STOREFRONT_PRODUCTS_LIMIT = 50;

export interface FetchHomeGridProductsParams {
  currency?: CurrencyConfig;
  limit: number;
  merchantId?: string;
  signal?: AbortSignal;
  storeSlug?: string;
}

interface StorefrontProductsApiResponse {
  products?: unknown;
}

function parseFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      return null;
    }
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function normalizeHomeProductSource(
  value: unknown
): HomeProductCardSource | null {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const candidate = value as Record<string, unknown>;
  const price = parseFiniteNumber(candidate.price);
  if (
    (typeof candidate.id !== 'string' && typeof candidate.id !== 'number') ||
    typeof candidate.name !== 'string' ||
    price === null
  ) {
    return null;
  }

  return {
    ...(candidate as unknown as HomeProductCardSource),
    price,
  };
}

export function buildHomeGridProductsEndpoint({
  limit,
  merchantId,
  storeSlug,
}: Pick<FetchHomeGridProductsParams, 'limit' | 'merchantId' | 'storeSlug'>):
  | string
  | null {
  const boundedLimit = Math.min(
    MAX_STOREFRONT_PRODUCTS_LIMIT,
    Math.max(1, Math.round(limit))
  );
  const params = new URLSearchParams({
    limit: String(boundedLimit),
    compact: 'true',
    has_images: 'true',
  });

  if (merchantId && VALID_UUID_PATTERN.test(merchantId.trim())) {
    params.set('merchant_id', merchantId.trim());
    return `/api/storefront/products?${params.toString()}`;
  }

  const trimmedSlug = storeSlug?.trim();
  if (trimmedSlug) {
    return `/api/storefront/${encodeURIComponent(trimmedSlug)}/products?${params.toString()}`;
  }

  return null;
}

export async function fetchHomeGridProducts({
  currency = DEFAULT_HOME_FEED_CURRENCY,
  limit,
  merchantId,
  signal,
  storeSlug,
}: FetchHomeGridProductsParams): Promise<Product[]> {
  const endpoint = buildHomeGridProductsEndpoint({
    limit,
    merchantId,
    storeSlug,
  });
  if (!endpoint) {
    return [];
  }

  const response = await fetch(endpoint, { signal });
  if (!response.ok) {
    throw new Error(`Failed to fetch home products (${response.status})`);
  }

  const data = (await response.json()) as StorefrontProductsApiResponse;
  if (!data || !Array.isArray(data.products)) {
    throw new Error('Unexpected storefront products response shape');
  }

  const sources = data.products
    .map(normalizeHomeProductSource)
    .filter((entry): entry is HomeProductCardSource => entry !== null);
  if (data.products.length > 0 && sources.length === 0) {
    throw new Error('Malformed storefront product items in response');
  }

  return mapHomeProductCards(sources, currency, {
    includeGalleryImages: false,
  });
}

/**
 * Keep the server-rendered initial slice pinned in its exact indices so
 * fallback-cached images and above-fold card positions stay stable, while
 * appending deduplicated fetched items (smartphones prioritized within the
 * appended tail).
 */
export function mergeHomeGridProducts(
  initialProducts: readonly Product[],
  fetchedProducts: readonly Product[],
  maxTotalCount?: number
): Product[] {
  const seenIds = new Set(initialProducts.map((product) => String(product.id)));
  const remaining = fetchedProducts.filter((product) => {
    const key = String(product.id);
    if (seenIds.has(key)) {
      return false;
    }
    seenIds.add(key);
    return true;
  });

  const merged = [...initialProducts, ...prioritizeSmartphoneProducts(remaining)];
  if (
    typeof maxTotalCount === 'number' &&
    maxTotalCount > initialProducts.length
  ) {
    return merged.slice(0, maxTotalCount);
  }
  return merged;
}
