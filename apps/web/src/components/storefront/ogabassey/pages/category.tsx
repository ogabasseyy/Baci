'use client';
// Template preview

import { ChevronRight, Filter, LayoutGrid, List, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import React, { useEffect, useState } from 'react';
import { useCart } from '@/hooks/cart';
import { DeferredAdUnit } from '../components/deferred-ad-unit';
import { BannerCarousel } from '../components/BannerCarousel';
import {
  CategoryFiltersSidebar,
  type FilterState,
} from '../components/CategoryFiltersSidebar';
import { ProductCard } from '../components/ProductCard';
import { products } from '../data/products';
import type { Product } from '../types';
import { serializeCategoryAdRefreshKey } from './serialize-category-ad-refresh-key';
import { useCategoryFiltering } from './use-category-filtering';

interface OgabasseyV2CategoryPageProps {
  storeSlug?: string;
  categoryName: string;
}

export const OgabasseyV2CategoryPage: React.FC<
  OgabasseyV2CategoryPageProps
> = ({ storeSlug, categoryName }) => {
  const _router = useRouter();
  const { addToCart } = useCart();
  const [addedItems, setAddedItems] = useState<number[]>([]);
  const [isMobileFilterOpen, setIsMobileFilterOpen] = useState(false);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');

  // Scroll to top on mount (the page remounts per category). Filters already
  // initialize via useCategoryFiltering, so no reset is needed.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  // Derived Data: Products in the current Category
  const decodedCategory = decodeURIComponent(categoryName);
  const categoryProducts = products.filter(
    (p) => decodedCategory === 'All' || p.category === decodedCategory
  );

  const {
    availableOptions,
    filteredProducts,
    filters,
    initialFilterState,
    setFilters,
  } = useCategoryFiltering(categoryProducts);

  const handleFilterChange = (
    section: keyof FilterState,
    value: string | number
  ) => {
    if (section === 'minPrice' || section === 'maxPrice') {
      setFilters((prev) => ({ ...prev, [section]: value }));
    } else {
      // Checkbox logic
      setFilters((prev) => {
        const list = prev[section] as string[];
        const valStr = value as string;
        if (list.includes(valStr)) {
          return { ...prev, [section]: list.filter((item) => item !== valStr) };
        } else {
          return { ...prev, [section]: [...list, valStr] };
        }
      });
    }
  };

  const handleAddToCart = (e: React.MouseEvent, product: Product) => {
    e.preventDefault();
    e.stopPropagation();

    if (addToCart(product as any, 1) === 'rejected') {
      return;
    }

    const pid =
      typeof product.id === 'string'
        ? Number.parseInt(product.id, 10)
        : product.id;
    setAddedItems((prev) => [...prev, pid]);
    setTimeout(() => {
      setAddedItems((prev) => prev.filter((id) => id !== pid));
    }, 2000);
  };

  const pageTitle =
    decodedCategory === 'All' ? 'All Products' : decodedCategory;

  return (
    <div className="min-h-screen bg-gray-50 pb-20 pt-4">
      {/* Header Ad replaced with Banner Carousel */}
      <div className="max-w-[1400px] mx-auto px-4 md:px-6 mb-4">
        <BannerCarousel className="h-40 md:h-52" />
      </div>

      {/* Breadcrumb & Header */}
      <div className="max-w-[1400px] mx-auto px-4 md:px-6 mb-6">
        <nav className="flex items-center text-sm text-gray-500 overflow-x-auto whitespace-nowrap pb-2">
          <Link href={`/${storeSlug || 'ogabassey'}` as any} className="hover:text-red-600 transition-colors">
            Home
          </Link>
          <ChevronRight size={16} className="mx-2" />
          <span className="text-gray-900 font-medium">{pageTitle}</span>
        </nav>

        <div className="mt-4 flex items-end justify-between">
          <div>
            <h1 className="text-3xl md:text-4xl font-bold text-gray-900">
              {pageTitle}
            </h1>
            <p className="text-gray-500 text-sm mt-1">
              {filteredProducts.length} results found
            </p>
          </div>

          {/* View Mode & Mobile Filter Toggle */}
          <div className="flex items-center gap-2">
            <div className="hidden md:flex items-center bg-white rounded-lg p-1 border border-gray-200">
              <button
                type="button"
                aria-label="Grid view"
                onClick={() => setViewMode('grid')}
                className={`p-2 rounded-md transition-all ${viewMode === 'grid' ? 'bg-gray-100 text-gray-900 shadow-sm' : 'text-gray-400 hover:text-gray-600'}`}
              >
                <LayoutGrid size={18} />
              </button>
              <button
                type="button"
                aria-label="List view"
                onClick={() => setViewMode('list')}
                className={`p-2 rounded-md transition-all ${viewMode === 'list' ? 'bg-gray-100 text-gray-900 shadow-sm' : 'text-gray-400 hover:text-gray-600'}`}
              >
                <List size={18} />
              </button>
            </div>

            <button type="button"
              onClick={() => setIsMobileFilterOpen(true)}
              className="md:hidden flex items-center gap-2 bg-red-600 text-white px-4 py-2.5 rounded-xl text-sm font-bold shadow-md active:scale-95"
            >
              <Filter size={16} /> Filters
            </button>
          </div>
        </div>
      </div>

      <div className="max-w-[1400px] mx-auto px-4 md:px-6">
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-4 xl:grid-cols-[300px_minmax(0,1fr)]">
          {/* Sidebar Filters (Desktop) */}
          <div className="hidden lg:col-span-1 lg:block xl:col-span-1">
            <CategoryFiltersSidebar
              filters={filters}
              availableOptions={availableOptions}
              onFilterChange={handleFilterChange}
              onClearFilters={() => setFilters(initialFilterState)}
            />
            {filteredProducts.length > 0 && (
              <div className="mt-6 hidden xl:sticky xl:top-24 xl:block">
                <DeferredAdUnit
                  activateOnInteraction
                  activateOnScroll
                  placementKey="SIDEBAR_HALF_PAGE"
                  refreshKey={serializeCategoryAdRefreshKey(
                    filters,
                    1,
                    viewMode
                  )}
                  slotInstance="category-sidebar"
                  timeoutMs={0}
                />
              </div>
            )}
          </div>

          {/* Product Grid */}
          <div className="min-w-0 lg:col-span-3 xl:col-span-1">
            {filteredProducts.length === 0 ? (
              <div className="text-center py-20 bg-white rounded-2xl border border-gray-100 shadow-sm">
                <div className="size-16 bg-gray-50 rounded-full flex items-center justify-center mx-auto mb-4">
                  <Filter className="text-gray-400" size={32} />
                </div>
                <h2 className="text-lg font-bold text-gray-900 mb-1">
                  No products found
                </h2>
                <p className="text-gray-500 text-sm mb-6">
                  Try adjusting your filters to find what you're looking for.
                </p>
                <button type="button"
                  onClick={() => setFilters(initialFilterState)}
                  className="text-red-600 font-bold hover:underline"
                >
                  Clear all filters
                </button>
              </div>
            ) : (
              <div
                className={
                  viewMode === 'grid'
                    ? 'grid grid-cols-2 md:grid-cols-3 gap-4 md:gap-6'
                    : 'flex flex-col gap-4'
                }
              >
                {filteredProducts.map((product, index) => {
                  const isAdded = addedItems.includes(
                    typeof product.id === 'string'
                      ? Number.parseInt(product.id, 10)
                      : product.id
                  );
                  return (
                    <React.Fragment key={product.id}>
                      <ProductCard
                        product={product}
                        onAddToCart={handleAddToCart}
                        isAdded={isAdded}
                        viewMode={viewMode}
                      />
                      {/* Ad insertion logic */}
                      {viewMode === 'grid' && (index === 5 || index === 11) && (
                        <div className="col-span-2 md:col-span-3 my-4">
                          <DeferredAdUnit
                            activateOnInteraction
                            activateOnScroll
                            placementKey="PRODUCT_GRID_MPU"
                            slotInstance={`category-${index + 1}`}
                            timeoutMs={0}
                          />
                        </div>
                      )}
                      {viewMode === 'list' && (index === 3 || index === 7) && (
                        <div className="w-full my-4">
                          <DeferredAdUnit
                            activateOnInteraction
                            activateOnScroll
                            placementKey="PRODUCT_GRID_MPU"
                            slotInstance={`category-${index + 1}`}
                            timeoutMs={0}
                          />
                        </div>
                      )}
                    </React.Fragment>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Mobile Filter Drawer */}
      {isMobileFilterOpen && (
        <div className="fixed inset-0 z-60 flex justify-end">
          <button
            type="button"
            aria-label="Dismiss filters backdrop"
            tabIndex={-1}
            className="absolute inset-0 border-0 bg-black/50 p-0 backdrop-blur-xs"
            onClick={() => setIsMobileFilterOpen(false)}
          />
          <div className="relative w-full max-w-xs bg-white h-full shadow-2xl overflow-y-auto animate-in slide-in-from-right duration-300">
            <div className="sticky top-0 bg-white z-10 px-5 py-4 border-b border-gray-100 flex items-center justify-between">
              <h2 className="font-bold text-lg text-gray-900">Filters</h2>
              <button type="button"
                onClick={() => setIsMobileFilterOpen(false)}
                className="p-1 hover:bg-gray-100 rounded-full"
              >
                <X size={24} className="text-gray-500" />
              </button>
            </div>
            <div className="p-5 pb-24">
              <CategoryFiltersSidebar
                filters={filters}
                availableOptions={availableOptions}
                onFilterChange={handleFilterChange}
                onClearFilters={() => setFilters(initialFilterState)}
                className="border-none shadow-none p-0"
              />
            </div>
            <div className="absolute bottom-0 left-0 right-0 p-4 bg-white border-t border-gray-100">
              <button type="button"
                onClick={() => setIsMobileFilterOpen(false)}
                className="w-full bg-red-600 text-white font-bold py-3 rounded-xl shadow-lg active:scale-95"
              >
                Show {filteredProducts.length} Results
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
