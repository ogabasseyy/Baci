'use client';

import type { RefObject } from 'react';
import { Loader2, Search, X } from 'lucide-react';
import { CdnFormatImage } from '@/components/storefront/cdn-format-image';
import type { SearchResultProduct } from './comparison-search-types';

const _priceFormatterCache = new Map<string, Intl.NumberFormat>();

function getPriceFormatter(
  locale: string,
  currency: string
): Intl.NumberFormat {
  const key = `${locale}:${currency}`;
  let formatter = _priceFormatterCache.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
    });
    _priceFormatterCache.set(key, formatter);
  }
  return formatter;
}

interface ComparisonSlotSearchOverlayProps {
  slotIdx: number;
  isSearching: boolean;
  onCancel: () => void;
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

export function ComparisonSlotSearchOverlay({
  slotIdx,
  isSearching,
  onCancel,
  query,
  setQuery,
  results,
  loading,
  searchError,
  onSelectProduct,
  searchInputRef,
  locale = 'en-NG',
  currencyCode = 'NGN',
}: ComparisonSlotSearchOverlayProps) {
  if (!isSearching) {
    return null;
  }

  const priceFormatter = getPriceFormatter(locale, currencyCode);

  return (
    <div className="ogab-comparison__search">
      <div className="ogab-comparison__search-header">
        <span className="ogab-comparison__search-title">
          Add Product
        </span>
        <button
          type="button"
          onClick={onCancel}
          aria-label={`Cancel search in comparison slot ${slotIdx + 1}`}
          className="ogab-comparison__remove"
        >
          <X size={16} />
        </button>
      </div>
      <div className="ogab-comparison__search-field">
        <Search
          size={14}
          className="ogab-comparison__search-icon"
        />
        <input
          ref={searchInputRef}
          type="text"
          aria-label="Search products"
          placeholder="Type to search..."
          className="ogab-comparison__input"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') onCancel();
          }}
        />
      </div>

      <div className="ogab-comparison__results">
        {loading && (
          <output
            className="ogab-comparison__message"
            aria-label="Loading products"
          >
            <Loader2 className="animate-spin" size={20} />
          </output>
        )}

        {!loading && searchError && (
          <div
            className="ogab-comparison__message"
            role="alert"
          >
            {searchError}
          </div>
        )}

        {!loading && !searchError && results.length > 0 && (
          <div className="ogab-comparison__result-list">
            {results.map((result) => (
              <button
                type="button"
                key={result.id}
                onClick={() => onSelectProduct(result)}
                className="ogab-comparison__result"
              >
                <div className="ogab-comparison__result-image">
                  <CdnFormatImage
                    src={result.image || result.imageLarge || '/placeholder.png'}
                    alt={result.name}
                    fill
                    sizes="32px"
                    className="object-contain"
                  />
                </div>
                <div className="ogab-comparison__result-info">
                  <div className="ogab-comparison__result-name">
                    {result.name}
                  </div>
                  <div className="ogab-comparison__result-price">
                    {priceFormatter.format(result.price)}
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}

        {!loading && !searchError && query && results.length === 0 && (
          <div className="ogab-comparison__message">
            No products found
          </div>
        )}
      </div>
    </div>
  );
}
