import type { CurrencyConfig } from '@/lib/currency';
import type { Product } from '../types';
import type { HomeGridProductSort } from './build-home-grid-products-endpoint';
import type { fetchHomeGridProducts } from './fetch-home-grid-products';
import { mergeHomeGridProducts } from './merge-home-grid-products';

const MAX_REMOTE_HOME_FETCH_LIMIT = 50;

export interface LoadRemoteHomeProductsParams {
  baseProducts: readonly Product[];
  configuredTotal: number;
  currency?: CurrencyConfig;
  fetchMore: typeof fetchHomeGridProducts;
  homeSort?: HomeGridProductSort;
  isCancelled: () => boolean;
  merchantId?: string;
  nextCount: number;
  remainingProductIds?: readonly string[];
  signal: AbortSignal;
  storeSlug?: string;
  onSettled: (result: {
    exhausted: boolean;
    merged: Product[] | null;
    nextDisplayCount?: number;
  }) => void;
}

/**
 * Module-scope async fetcher so try/catch stays outside hook bodies
 * (React Compiler compatibility) and cancels stale responses before committing.
 */
export async function loadRemoteHomeProducts(
  params: LoadRemoteHomeProductsParams
) {
  try {
    const fetchLimit = Math.min(
      MAX_REMOTE_HOME_FETCH_LIMIT,
      Math.max(params.configuredTotal, params.nextCount) +
        params.baseProducts.length
    );
    const fetched = await params.fetchMore({
      currency: params.currency,
      ids: params.remainingProductIds,
      limit: fetchLimit,
      merchantId: params.merchantId,
      signal: params.signal,
      sort: params.homeSort,
      storeSlug: params.storeSlug,
    });
    if (params.isCancelled()) {
      return;
    }
    const merged = mergeHomeGridProducts(
      params.baseProducts,
      fetched,
      params.configuredTotal,
      params.remainingProductIds
    );
    const exhausted =
      merged.length <= params.baseProducts.length ||
      merged.length < params.configuredTotal;
    params.onSettled({
      exhausted,
      merged,
      nextDisplayCount: params.nextCount,
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      return;
    }
    if (!params.isCancelled()) {
      console.error('[HomeProductGrid] Failed to load more products', error);
      params.onSettled({ exhausted: false, merged: null });
    }
  }
}
