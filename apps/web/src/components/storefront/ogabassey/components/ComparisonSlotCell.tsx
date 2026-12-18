'use client';

import Link from 'next/link';
import { type RefObject, useEffect, useRef } from 'react';
import { Plus, X } from 'lucide-react';
import { CdnFormatImage } from '@/components/storefront/cdn-format-image';
import { asRoute } from '@/lib/routes';
import type { Product } from '../types';
import { ComparisonSlotSearchOverlay } from './ComparisonSlotSearchOverlay';
import type { SearchResultProduct } from './comparison-search-types';

interface ComparisonSlotCellProps {
  slotIdx: number;
  product?: Product;
  isSearching: boolean;
  mainCategoryLabel?: string;
  getProductHref: (product: Product) => string;
  onRemoveProduct: (slotIdx: number) => void;
  onStartSearch: (slotIdx: number) => void;
  onCancelSearch: () => void;
  query: string;
  setQuery: (query: string) => void;
  results: SearchResultProduct[];
  loading: boolean;
  searchError?: string | null;
  onSelectProduct: (product: SearchResultProduct) => void;
  searchInputRef: RefObject<HTMLInputElement | null>;
  locale?: string;
  currencyCode?: string;
}

export function ComparisonSlotCell({
  slotIdx,
  product,
  isSearching,
  mainCategoryLabel,
  getProductHref,
  onRemoveProduct,
  onStartSearch,
  onCancelSearch,
  query,
  setQuery,
  results,
  loading,
  searchError,
  onSelectProduct,
  searchInputRef,
  locale,
  currencyCode,
}: ComparisonSlotCellProps) {
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const wasSearching = useRef(false);
  useEffect(() => {
    if (wasSearching.current && !isSearching) addButtonRef.current?.focus();
    wasSearching.current = isSearching;
  }, [isSearching]);

  return (
    <div className="ogab-comparison__product">
      {product ? (
        <>
          <button
            type="button"
            onClick={() => onRemoveProduct(slotIdx)}
            className="ogab-comparison__remove"
            aria-label={`Remove product ${product.name}`}
          >
            <X size={16} />
          </button>
          <div className="ogab-comparison__image">
            <CdnFormatImage
              src={product.images?.[0] || product.image || '/placeholder.png'}
              alt={product.name}
              fill
              sizes="112px"
              className="object-contain"
            />
          </div>
          <Link
            href={asRoute(getProductHref(product))}
            className="ogab-comparison__name"
          >
            {product.name}
          </Link>
          <p className="ogab-comparison__price">
            {product.price}
          </p>
        </>
      ) : (
        <div className="ogab-comparison__empty">
          {isSearching ? (
            <ComparisonSlotSearchOverlay
              slotIdx={slotIdx}
              isSearching={isSearching}
              onCancel={onCancelSearch}
              query={query}
              setQuery={setQuery}
              results={results}
              loading={loading}
              searchError={searchError}
              onSelectProduct={onSelectProduct}
              searchInputRef={searchInputRef}
              locale={locale}
              currencyCode={currencyCode}
            />
          ) : (
            <button
              type="button"
              ref={addButtonRef}
              onClick={() => onStartSearch(slotIdx)}
              className="ogab-comparison__add"
            >
              <div className="ogab-comparison__add-icon">
                <Plus size={20} />
              </div>
              <span className="ogab-comparison__add-label">
                Compare Similar {mainCategoryLabel || 'Products'}
              </span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
