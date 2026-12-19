'use client';
import { ArrowRight, Smartphone } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import React, { type ReactNode, useEffect, useState } from 'react';
import { useCart } from '@/hooks/cart';
import { useMerchantSafe } from '@/hooks/use-merchant-client';
import { STOREFRONT_PRODUCTS_PER_PAGE } from '@/lib/storefront-pagination';
import { yieldToScheduler } from '@/lib/yield-to-scheduler';
import type { FilterState } from '../components/CategoryFiltersSidebar';
import { CategoryRecentCarousel } from '../components/CategoryRecentCarousel';
import type { Product } from '../types';
import { createCategoryAddToCartHandler } from './category-add-to-cart';
import { buildCategoryDisplayTitle } from './category-display-title';
import { shouldRouteGraphicsChangeThroughServer } from './category-graphics-routing';
import styles from './category-page.module.css';
import {
  buildAvailableFilterOptions,
  filterCategoryProducts,
  hasActiveFilterSelection,
  INITIAL_CATEGORY_FILTER_STATE,
} from './category-page-derivations';
import { CategoryPageMobileFilterDrawer } from './category-page-mobile-filter-drawer';
import { CategoryPageResults } from './category-page-results';
import { CategoryPageToolbar } from './category-page-toolbar';
import { deriveCategoryPaginationState } from './derive-category-pagination-state';
import { resolveCategoryLeadMediaState } from './resolve-category-lead-media-state';
import { useServerCategoryGraphicsFilter } from './use-server-category-graphics-filter';

export interface CategorySEOProps {
  /** Opt-in set from the server-resolved merchant, never the URL spelling. */
  prioritizeFirstRowImages?: boolean;
  /** Server-rendered category hub sections composed in the RSC boundary. */
  hubSections?: ReactNode;
  /** Products fetched from Supabase by the server page */
  products?: Product[];
  /** Optional category image URL from database */
  categoryImage?: string | null;
  currentPage?: number;
  itemsPerPage?: number;
  productsArePrePaginated?: boolean;
  /** Demote when a parent route already committed the page H1. */
  titleHeading?: 'h1' | 'h2';
  hideCommittedHero?: boolean;
  hasExternalHubSections?: boolean;
  totalProductCount?: number;
  graphicsOptions?: string[];
  selectedGraphics?: string[];
  /** Hub overrides: indexable pagination base + cap-validation slug. */
  paginationBasePath?: string;
  hubSlug?: string;
}

export const CategoryPage: React.FC<CategorySEOProps> = ({
  prioritizeFirstRowImages = false,
  hubSections,
  products = [],
  categoryImage,
  currentPage = 1,
  itemsPerPage = STOREFRONT_PRODUCTS_PER_PAGE,
  productsArePrePaginated = false,
  titleHeading = 'h1',
  hideCommittedHero = false,
  hasExternalHubSections = false,
  totalProductCount,
  graphicsOptions = [],
  selectedGraphics = [],
  paginationBasePath,
  hubSlug,
}) => {
  const params = useParams();
  const categoryName = (params?.category || 'All') as string;
  const categorySlug =
    typeof params?.category === 'string' ? params.category : '';
  const { addToCart } = useCart();
  const [addedItems, setAddedItems] = useState<string[]>([]);
  const [isMobileFilterOpen, setIsMobileFilterOpen] = useState(false);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');

  const merchantContext = useMerchantSafe();
  const basePath = merchantContext?.basePath ?? '';
  const serverGraphicsFilter = useServerCategoryGraphicsFilter({
    availableGraphics: graphicsOptions,
    basePath,
    categoryName,
    selectedGraphics,
    hubSlug,
  });
  const safeItemsPerPage =
    Number.isInteger(itemsPerPage) && itemsPerPage > 0
      ? itemsPerPage
      : STOREFRONT_PRODUCTS_PER_PAGE;
  const { filters, setFilters } = serverGraphicsFilter;

  useEffect(() => {
    if (!isMobileFilterOpen) return;
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsMobileFilterOpen(false);
    };
    document.addEventListener('keydown', handleEscape);
    return () => document.removeEventListener('keydown', handleEscape);
  }, [isMobileFilterOpen]);

  // When the server pre-paginated only the current slice, a client-side filter
  // index would be misleading, so disable client filtering in that case.
  const hasPartialPrePaginatedProducts =
    productsArePrePaginated &&
    typeof totalProductCount === 'number' &&
    Number.isInteger(totalProductCount) &&
    totalProductCount > products.length;
  const canUseClientFilters = !hasPartialPrePaginatedProducts;
  const hasServerGraphicsFilter = serverGraphicsFilter.enabled;
  const canShowFilters = canUseClientFilters || hasServerGraphicsFilter;

  const clientAvailableOptions = buildAvailableFilterOptions(
    products,
    canUseClientFilters
  );
  const availableOptions = {
    ...clientAvailableOptions,
    graphics: hasServerGraphicsFilter
      ? graphicsOptions
      : clientAvailableOptions.graphics,
  };
  const filteredProducts = filterCategoryProducts(
    products,
    filters,
    canUseClientFilters
  );
  const hasActiveFilters = hasActiveFilterSelection(
    filters,
    canUseClientFilters
  );

  const {
    paginationProductCount,
    totalPages,
    currentPageNumber,
    pageStartIndex,
    visibleProducts,
    hasKnownProducts,
    hasVisibleProducts,
    visibleProductEndIndex,
  } = deriveCategoryPaginationState({
    filteredProducts,
    hasActiveFilters,
    productsArePrePaginated,
    totalProductCount,
    safeItemsPerPage,
    currentPage,
  });

  const handleFilterChange = async (
    section: keyof FilterState,
    value: string | number
  ) => {
    if (
      section === 'graphics' &&
      shouldRouteGraphicsChangeThroughServer({
        canUseClientFilters,
        hasServerGraphicsFilter,
        hasUrlGraphicsSelection: selectedGraphics.length > 0,
      })
    ) {
      serverGraphicsFilter.toggle(String(value), filters.graphics);
      return;
    }

    if (!canUseClientFilters) return;

    // The min/max price fields are controlled <input>s (value={filters.minPrice}
    // in CategoryFiltersSidebar). Deferring their state update across a
    // scheduler.yield() task boundary lets React restore the stale controlled
    // value between keystrokes, dropping/flickering typed characters — so commit
    // price edits synchronously.
    if (section === 'minPrice' || section === 'maxPrice') {
      setFilters((prev) => ({ ...prev, [section]: value }));
      return;
    }

    // Checkbox/grid filters re-render the whole product grid. Yield the main
    // thread first so the click/tap gets a paint before the synchronous filter
    // pass + grid re-render (INP presentation-delay fix; no-op where
    // scheduler.yield is absent).
    await yieldToScheduler();

    setFilters((prev) => {
      const list = prev[section] as string[];
      const valStr = value as string;
      if (list.includes(valStr)) {
        return { ...prev, [section]: list.filter((item) => item !== valStr) };
      }
      return { ...prev, [section]: [...list, valStr] };
    });
  };

  const handleAddToCart = createCategoryAddToCartHandler(
    addToCart,
    setAddedItems
  );

  const displayTitle = buildCategoryDisplayTitle(categoryName);

  const categoryPath =
    paginationBasePath ?? serverGraphicsFilter.paginationPath;
  const clearFilters = () => {
    if (hasServerGraphicsFilter && selectedGraphics.length > 0) {
      serverGraphicsFilter.clear();
    }
    setFilters(INITIAL_CATEGORY_FILTER_STATE);
  };

  const handleViewModeChange = async (mode: 'grid' | 'list') => {
    await yieldToScheduler();
    setViewMode(mode);
  };

  const { showFeaturedCarousel, prioritizeGridFirstRow, preloadGridFirstCard } =
    resolveCategoryLeadMediaState({
      categorySlug,
      products,
      categoryImage,
      productsArePrePaginated,
      currentPage,
      currentPageNumber,
      prioritizeFirstRowImages,
      viewMode,
    });

  return (
    <div
      className={`${styles.page} ${hasExternalHubSections ? '' : 'min-h-screen pb-20'} ${hideCommittedHero ? '' : 'pt-4'}`.trim()}
    >
      {merchantContext?.merchant?.slug === 'ogabassey' && categorySlug === 'smartphones' && (
        <Link
          href={`${basePath}/phone-finder` as `/${string}`}
          prefetch={false}
          className="mx-4 mb-4 flex min-h-12 items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-800 hover:bg-red-100"
        >
          <Smartphone size={18} aria-hidden="true" />
          Find and compare phones
          <ArrowRight className="ml-auto" size={18} aria-hidden="true" />
        </Link>
      )}
      <CategoryPageToolbar
        hideCommittedHero={hideCommittedHero}
        featured={!hideCommittedHero && showFeaturedCarousel ? (
            <CategoryRecentCarousel
              categoryImage={categoryImage}
              categoryName={displayTitle}
              key={categorySlug}
              preloadLeadImage={prioritizeFirstRowImages}
              prioritizeLeadImage
              products={products}
            />
          ) : null}
        basePath={basePath}
        displayTitle={displayTitle}
        paginationProductCount={paginationProductCount}
        titleHeading={titleHeading}
        viewMode={viewMode}
        onViewModeChange={handleViewModeChange}
        canShowFilters={canShowFilters}
        onOpenMobileFilter={() => setIsMobileFilterOpen(true)}
      />

      <CategoryPageResults
        prioritizeFirstRowImages={prioritizeGridFirstRow}
        preloadFirstCard={preloadGridFirstCard}
        canShowFilters={canShowFilters}
        showPriceFilter={canUseClientFilters}
        filters={filters}
        availableOptions={availableOptions}
        onFilterChange={handleFilterChange}
        onClearFilters={clearFilters}
        viewMode={viewMode}
        visibleProducts={visibleProducts}
        addedItems={addedItems}
        onAddToCart={handleAddToCart}
        hasKnownProducts={hasKnownProducts}
        hasVisibleProducts={hasVisibleProducts}
        hasActiveFilters={hasActiveFilters}
        filteredProductCount={filteredProducts.length}
        pageStartIndex={pageStartIndex}
        visibleProductEndIndex={visibleProductEndIndex}
        paginationProductCount={paginationProductCount}
        currentPageNumber={currentPageNumber}
        totalPages={totalPages}
        pageTitle={displayTitle}
        categoryPath={categoryPath}
      />

      {hubSections}

      {isMobileFilterOpen && canShowFilters && (
        <CategoryPageMobileFilterDrawer
          filters={filters}
          availableOptions={availableOptions}
          onFilterChange={handleFilterChange}
          onClearFilters={clearFilters}
          onClose={() => setIsMobileFilterOpen(false)}
          paginationProductCount={paginationProductCount}
          showPriceFilter={canUseClientFilters}
        />
      )}
    </div>
  );
};
