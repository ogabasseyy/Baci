import { prioritizeSmartphoneProducts } from '@baci/shared/storefront/prioritize-smartphone-products';
import { useEffect, useRef, useState } from 'react';
import type { CurrencyConfig } from '@/lib/currency';
import type { Product } from '../types';
import {
  fetchHomeGridProducts,
  mergeHomeGridProducts,
} from './fetch-home-grid-products';
import {
  FALLBACK_RENDERED_IMAGE_COUNT,
  PRODUCTS_PER_PAGE,
} from './home-product-grid-constants';
import { useFallbackSwapPage } from './home-product-grid-fallback-swap';
import { hasRealProducts } from './useHomePreviewCatalog';

interface UseHomeProductGridPaginationOptions {
  products?: Product[];
  previewCatalog: Product[] | null;
  totalProductCount?: number;
  merchantId?: string;
  storeSlug?: string;
  currency?: CurrencyConfig;
  initialDisplayCount: number;
  replayLoadMore: boolean;
  matchFallbackImageTier: boolean;
  fetchMoreProducts?: typeof fetchHomeGridProducts;
}

const MAX_REMOTE_HOME_FETCH_LIMIT = 50;
const LOAD_MORE_ERROR_MESSAGE =
  'Unable to load more products. Please try again.';

// Module-scope helper so try/catch/finally lives outside the hook body
// (React Compiler cannot lower try statements with finalizers inside hooks).
async function loadRemoteHomeProducts(params: {
  baseProducts: readonly Product[];
  configuredTotal: number;
  currency?: CurrencyConfig;
  fetchMore: typeof fetchHomeGridProducts;
  isCancelled: () => boolean;
  merchantId?: string;
  nextCount: number;
  signal: AbortSignal;
  storeSlug?: string;
  onSettled: (result: {
    exhausted: boolean;
    merged: Product[] | null;
    nextDisplayCount?: number;
  }) => void;
}) {
  try {
    const fetchLimit = Math.min(
      MAX_REMOTE_HOME_FETCH_LIMIT,
      Math.max(params.configuredTotal, params.nextCount) +
        params.baseProducts.length
    );
    const fetched = await params.fetchMore({
      currency: params.currency,
      limit: fetchLimit,
      merchantId: params.merchantId,
      signal: params.signal,
      storeSlug: params.storeSlug,
    });
    if (params.isCancelled()) return;
    const merged = mergeHomeGridProducts(
      params.baseProducts,
      fetched,
      params.configuredTotal
    );
    const exhausted =
      merged.length <= params.baseProducts.length ||
      merged.length < params.configuredTotal;
    params.onSettled({ exhausted, merged, nextDisplayCount: params.nextCount });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') return;
    if (!params.isCancelled()) {
      console.error('[HomeProductGrid] Failed to load more products', error);
      params.onSettled({ exhausted: false, merged: null });
    }
  }
}

export function useHomeProductGridPagination({
  products,
  previewCatalog,
  totalProductCount,
  merchantId,
  storeSlug,
  currency,
  initialDisplayCount,
  replayLoadMore,
  matchFallbackImageTier,
  fetchMoreProducts = fetchHomeGridProducts,
}: UseHomeProductGridPaginationOptions) {
  const { displayCount, setDisplayCount, isFallbackTierIndex } =
    useFallbackSwapPage({
      initialDisplayCount,
      replayLoadMore,
      matchFallbackImageTier,
      fallbackImageCount: FALLBACK_RENDERED_IMAGE_COUNT,
    });

  const [loadedProducts, setLoadedProducts] = useState<Product[] | null>(null);
  const [hasExhaustedRemote, setHasExhaustedRemote] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const inFlightRef = useRef(false);
  const isMountedRef = useRef(true);
  const clickAbortControllerRef = useRef<AbortController | null>(null);

  const [prevProducts, setPrevProducts] = useState(products);
  const [prevPreviewCatalog, setPrevPreviewCatalog] = useState(previewCatalog);
  const [prioritizedBaseProducts, setPrioritizedBaseProducts] = useState(() =>
    prioritizeSmartphoneProducts(
      hasRealProducts(products) ? products : (previewCatalog ?? [])
    )
  );
  if (products !== prevProducts || previewCatalog !== prevPreviewCatalog) {
    setPrevProducts(products);
    setPrevPreviewCatalog(previewCatalog);
    setPrioritizedBaseProducts(
      prioritizeSmartphoneProducts(
        hasRealProducts(products) ? products : (previewCatalog ?? [])
      )
    );
    if (products !== prevProducts) {
      setLoadedProducts(null);
      setHasExhaustedRemote(false);
      setIsLoadingMore(false);
      setLoadError(null);
    }
  }

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      clickAbortControllerRef.current?.abort();
      clickAbortControllerRef.current = null;
      inFlightRef.current = false;
    };
  }, []);

  const currencyCode = currency?.code;
  const currencyLocale = currency?.locale;
  const currencySymbol = currency?.symbol;
  const canFetchRemote = Boolean(merchantId || storeSlug);
  const featuredProducts = loadedProducts ?? prioritizedBaseProducts;
  const configuredTotal =
    canFetchRemote &&
    typeof totalProductCount === 'number' &&
    totalProductCount > prioritizedBaseProducts.length
      ? totalProductCount
      : prioritizedBaseProducts.length;
  const effectiveTotalCount = hasExhaustedRemote
    ? featuredProducts.length
    : Math.max(featuredProducts.length, configuredTotal);
  const needsRemoteFetch = Boolean(
    !hasExhaustedRemote &&
      loadedProducts === null &&
      canFetchRemote &&
      typeof totalProductCount === 'number' &&
      totalProductCount > prioritizedBaseProducts.length
  );

  const visibleProducts = featuredProducts.slice(0, displayCount);
  const hasMoreProducts = visibleProducts.length < effectiveTotalCount;

  useEffect(() => {
    if (
      !replayLoadMore ||
      !needsRemoteFetch ||
      displayCount <= prioritizedBaseProducts.length ||
      inFlightRef.current
    ) {
      return;
    }

    const resolvedCurrency =
      currencyCode && currencySymbol && currencyLocale
        ? { code: currencyCode, locale: currencyLocale, symbol: currencySymbol }
        : undefined;
    const controller = new AbortController();
    inFlightRef.current = true;
    setIsLoadingMore(true);
    setLoadError(null);

    void loadRemoteHomeProducts({
      baseProducts: prioritizedBaseProducts,
      configuredTotal,
      currency: resolvedCurrency,
      fetchMore: fetchMoreProducts,
      isCancelled: () => controller.signal.aborted || !isMountedRef.current,
      merchantId,
      nextCount: displayCount,
      signal: controller.signal,
      storeSlug,
      onSettled: ({ exhausted, merged }) => {
        inFlightRef.current = false;
        setIsLoadingMore(false);
        if (merged) {
          setLoadedProducts(merged);
          setLoadError(null);
          if (exhausted) setHasExhaustedRemote(true);
        } else {
          setDisplayCount(Math.max(1, initialDisplayCount));
          setLoadError(LOAD_MORE_ERROR_MESSAGE);
        }
      },
    });

    return () => {
      controller.abort();
      inFlightRef.current = false;
    };
  }, [
    configuredTotal,
    currencyCode,
    currencyLocale,
    currencySymbol,
    displayCount,
    fetchMoreProducts,
    initialDisplayCount,
    merchantId,
    needsRemoteFetch,
    prioritizedBaseProducts,
    replayLoadMore,
    setDisplayCount,
    storeSlug,
  ]);

  const handleLoadMore = () => {
    const nextCount = displayCount + PRODUCTS_PER_PAGE;
    if (!needsRemoteFetch) {
      setLoadError(null);
      setDisplayCount(nextCount);
      return;
    }
    if (inFlightRef.current) return;

    clickAbortControllerRef.current?.abort();
    const controller = new AbortController();
    clickAbortControllerRef.current = controller;
    inFlightRef.current = true;
    setIsLoadingMore(true);
    setLoadError(null);

    void loadRemoteHomeProducts({
      baseProducts: prioritizedBaseProducts,
      configuredTotal,
      currency,
      fetchMore: fetchMoreProducts,
      isCancelled: () => controller.signal.aborted || !isMountedRef.current,
      merchantId,
      nextCount,
      signal: controller.signal,
      storeSlug,
      onSettled: ({ exhausted, merged, nextDisplayCount }) => {
        if (clickAbortControllerRef.current === controller) {
          clickAbortControllerRef.current = null;
        }
        inFlightRef.current = false;
        setIsLoadingMore(false);
        if (merged) {
          setLoadedProducts(merged);
          setLoadError(null);
          if (exhausted) setHasExhaustedRemote(true);
          if (nextDisplayCount !== undefined) setDisplayCount(nextDisplayCount);
        } else {
          setLoadError(LOAD_MORE_ERROR_MESSAGE);
        }
      },
    });
  };

  return {
    effectiveTotalCount,
    featuredProducts,
    handleLoadMore,
    hasMoreProducts,
    isFallbackTierIndex,
    isLoadingMore,
    loadError,
    visibleProducts,
  } as const;
}
