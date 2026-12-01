import type { CurrencyConfig } from '@/lib/currency';
import {
  DEFAULT_HOME_FEED_CURRENCY,
  type HomeProductCardSource,
  mapHomeProductCards,
} from '../map-home-product-card';
import type { Product } from '../types';
import {
  buildHomeGridProductsEndpoint,
  type HomeGridProductSort,
  MAX_STOREFRONT_PRODUCTS_LIMIT,
} from './build-home-grid-products-endpoint';

export interface FetchHomeGridProductsParams {
  currency?: CurrencyConfig;
  ids?: readonly string[];
  limit: number;
  merchantId?: string;
  signal?: AbortSignal;
  sort?: HomeGridProductSort;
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

async function fetchEndpointSources(
  endpoint: string,
  signal?: AbortSignal
): Promise<HomeProductCardSource[]> {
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
  if (sources.length < data.products.length) {
    console.warn('[HomeProductGrid] Dropped malformed product items from response', {
      dropped: data.products.length - sources.length,
      endpoint,
    });
  }

  return sources;
}

/**
 * Fetches storefront home-grid continuation products and formats them using
 * the merchant's currency into omitted-description card props.
 */
export async function fetchHomeGridProducts({
  currency = DEFAULT_HOME_FEED_CURRENCY,
  ids,
  limit,
  merchantId,
  signal,
  sort,
  storeSlug,
}: FetchHomeGridProductsParams): Promise<Product[]> {
  const cleanIds = ids?.map((id) => id.trim()).filter(Boolean) ?? [];
  if (cleanIds.length > MAX_STOREFRONT_PRODUCTS_LIMIT) {
    const firstChunkEndpoint = buildHomeGridProductsEndpoint({
      ids: cleanIds.slice(0, MAX_STOREFRONT_PRODUCTS_LIMIT),
      limit,
      merchantId,
      sort,
      storeSlug,
    });
    if (!firstChunkEndpoint) {
      return [];
    }
    if (!firstChunkEndpoint.includes('ids=')) {
      const sources = await fetchEndpointSources(firstChunkEndpoint, signal);
      return mapHomeProductCards(sources, currency, {
        includeGalleryImages: false,
      });
    }

    const allSources: HomeProductCardSource[] = [];
    for (
      let offset = 0;
      offset < cleanIds.length;
      offset += MAX_STOREFRONT_PRODUCTS_LIMIT
    ) {
      const endpoint = buildHomeGridProductsEndpoint({
        ids: cleanIds.slice(offset, offset + MAX_STOREFRONT_PRODUCTS_LIMIT),
        limit,
        merchantId,
        sort,
        storeSlug,
      });
      if (!endpoint) {
        break;
      }
      const chunkSources = await fetchEndpointSources(endpoint, signal);
      allSources.push(...chunkSources);
    }
    return mapHomeProductCards(allSources, currency, {
      includeGalleryImages: false,
    });
  }

  const endpoint = buildHomeGridProductsEndpoint({
    ids: cleanIds,
    limit,
    merchantId,
    sort,
    storeSlug,
  });
  if (!endpoint) {
    return [];
  }

  const sources = await fetchEndpointSources(endpoint, signal);
  return mapHomeProductCards(sources, currency, {
    includeGalleryImages: false,
  });
}
