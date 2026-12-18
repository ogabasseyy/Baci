import { prioritizeSmartphoneProducts } from '@baci/shared/storefront/prioritize-smartphone-products';
import { useEffect, useRef, useState } from 'react';
import type { CurrencyConfig } from '@/lib/currency';
import type { Product } from '../types';
import type { HomeGridProductSort } from './build-home-grid-products-endpoint';
import { fetchHomeGridProducts } from './fetch-home-grid-products';
import {
  FALLBACK_RENDERED_IMAGE_COUNT,
  PRODUCTS_PER_PAGE,
} from './home-product-grid-constants';
import { useFallbackSwapPage } from './home-product-grid-fallback-swap';
import { loadRemoteHomeProducts } from './load-remote-home-products';
import { hasRealProducts } from './useHomePreviewCatalog';

interface UseHomeProductGridPaginationOptions {
  products?: Product[];
  previewCatalog: Product[] | null;
  totalProductCount?: number;
  remainingProductIds?: readonly string[];
  homeSort?: HomeGridProductSort;
  merchantId?: string;
  storeSlug?: string;
  currency?: CurrencyConfig;
  initialDisplayCount: number;
  replayLoadMore: boolean;
  matchFallbackImageTier: boolean;
  fetchMoreProducts?: typeof fetchHomeGridProducts;
}

const LOAD_MORE_ERROR_MESSAGE =
  'Unable to load more products. Please try again.';

export function useHomeProductGridPagination({
  products,
  previewCatalog,
  totalProductCount,
  remainingProductIds,
  homeSort,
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
  const requestGenerationRef = useRef(0);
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
      requestGenerationRef.current += 1;
      clickAbortControllerRef.current?.abort();
      clickAbortControllerRef.current = null;
      inFlightRef.current = false;
    };
  }, []);

  useEffect(() => {
    void products;
    void merchantId;
    void storeSlug;
    return () => {
      requestGenerationRef.current += 1;
      clickAbortControllerRef.current?.abort();
      clickAbortControllerRef.current = null;
      inFlightRef.current = false;
    };
  }, [products, merchantId, storeSlug]);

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
      inFlightRef.current ||
      loadError !== null
    ) {
      return;
    }

    const resolvedCurrency =
      currencyCode && currencySymbol && currencyLocale
        ? { code: currencyCode, locale: currencyLocale, symbol: currencySymbol }
        : undefined;
    const controller = new AbortController();
    const generation = requestGenerationRef.current;
    inFlightRef.current = true;
    setIsLoadingMore(true);

    void loadRemoteHomeProducts({
      baseProducts: prioritizedBaseProducts,
      configuredTotal,
      currency: resolvedCurrency,
      fetchMore: fetchMoreProducts,
      homeSort,
      isCancelled: () =>
        controller.signal.aborted ||
        !isMountedRef.current ||
        requestGenerationRef.current !== generation,
      merchantId,
      nextCount: displayCount,
      remainingProductIds,
      signal: controller.signal,
      storeSlug,
      onSettled: ({ exhausted, merged }) => {
        if (
          controller.signal.aborted ||
          !isMountedRef.current ||
          requestGenerationRef.current !== generation
        ) {
          return;
        }
        inFlightRef.current = false;
        setIsLoadingMore(false);
        if (merged) {
          setLoadedProducts(merged);
          setLoadError(null);
          if (exhausted) setHasExhaustedRemote(true);
        } else {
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
    homeSort,
    loadError,
    merchantId,
    needsRemoteFetch,
    prioritizedBaseProducts,
    remainingProductIds,
    replayLoadMore,
    storeSlug,
  ]);

  const handleLoadMore = () => {
    const nextCount =
      loadedProducts === null && displayCount > prioritizedBaseProducts.length
        ? displayCount
        : displayCount + PRODUCTS_PER_PAGE;
    if (!needsRemoteFetch) {
      setLoadError(null);
      setDisplayCount(nextCount);
      return;
    }
    if (inFlightRef.current) return;

    clickAbortControllerRef.current?.abort();
    const controller = new AbortController();
    const generation = requestGenerationRef.current;
    clickAbortControllerRef.current = controller;
    inFlightRef.current = true;
    setIsLoadingMore(true);
    setLoadError(null);

    void loadRemoteHomeProducts({
      baseProducts: prioritizedBaseProducts,
      configuredTotal,
      currency,
      fetchMore: fetchMoreProducts,
      homeSort,
      isCancelled: () =>
        controller.signal.aborted ||
        !isMountedRef.current ||
        requestGenerationRef.current !== generation,
      merchantId,
      nextCount,
      remainingProductIds,
      signal: controller.signal,
      storeSlug,
      onSettled: ({ exhausted, merged, nextDisplayCount }) => {
        if (
          controller.signal.aborted ||
          !isMountedRef.current ||
          requestGenerationRef.current !== generation
        ) {
          return;
        }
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
