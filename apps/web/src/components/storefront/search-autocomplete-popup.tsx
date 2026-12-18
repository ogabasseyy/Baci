import { Search, TrendingUp } from 'lucide-react';
import Image from 'next/image';
import { getProductUrl } from '@/lib/product-url';
import { cn } from '@/lib/utils';
import type {
  AutocompletePopularSearch,
  AutocompleteProduct,
} from './search-autocomplete-types';

interface SearchAutocompletePopupProps {
  canSubmitSearch: boolean;
  formatCurrencyCompact: (price: number) => string;
  hasResults: boolean;
  /**
   * True once the current query's fetch resolved successfully. Gates the
   * "No suggestions" message so it never appears during the debounce,
   * while loading, or after a failed request.
   */
  hasSuggestionsResponse: boolean;
  highlightedIndex: number;
  listboxId: string;
  loading: boolean;
  onChange: (value: string) => void;
  onClose: () => void;
  onPopularSearchSelect?: (query: string) => void;
  onSelectProduct?: (url: string) => void;
  onSubmitSearch: (query: string, source?: 'navbar' | 'see-all') => void;
  popularSearches: AutocompletePopularSearch[];
  suggestions: AutocompleteProduct[];
  trimmedValue: string;
  value: string;
}

/**
 * The popup container is deliberately NOT the listbox: a listbox may only
 * own option/group children, so the "See all results" action and the
 * loading status render as siblings beside it.
 */
export function SearchAutocompletePopup({
  canSubmitSearch,
  formatCurrencyCompact,
  hasResults,
  hasSuggestionsResponse,
  highlightedIndex,
  listboxId,
  loading,
  onChange,
  onClose,
  onPopularSearchSelect,
  onSelectProduct,
  onSubmitSearch,
  popularSearches,
  suggestions,
  trimmedValue,
  value,
}: SearchAutocompletePopupProps) {
  return (
    <div
      data-search-popup=""
      className="absolute z-50 mt-2 w-full rounded-xl border border-store-border bg-store-background text-store-background-text overflow-hidden ring-1 ring-store-background-text/5"
    >
      {/* Product routes omit the utility bundle. Keep popup geometry in
          the lazy autocomplete chunk so it is ready on the first keystroke. */}
      <style>{popupStyles}</style>
      {canSubmitSearch && (
        <button
          type="button"
          onClick={() => {
            onSubmitSearch(value, 'see-all');
            onClose();
          }}
          className="mt-1 flex w-full items-center justify-center gap-2 border-b border-store-border bg-store-secondary px-4 py-2.5 text-sm font-semibold text-store-primary transition-colors hover:bg-store-primary/10 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-store-primary"
        >
          <Search className="size-4" aria-hidden="true" />
          <span className="truncate">See all results for “{trimmedValue}”</span>
        </button>
      )}
      {hasResults && (
        <div id={listboxId} role="listbox" aria-label="Search suggestions">
          <div className="max-h-[400px] overflow-y-auto py-2">
            {/* Product suggestions */}
            {suggestions.length > 0 && (
              // biome-ignore lint/a11y/useSemanticElements: role="group" is correct for listbox groups
              <div
                className="mb-2"
                role="group"
                aria-labelledby="products-group-label"
              >
                <div
                  id="products-group-label"
                  className="px-4 py-2 text-[11px] font-bold uppercase tracking-wider text-store-background-text/75"
                >
                  Products
                </div>
                {suggestions.map((product, index) => (
                  <button
                    type="button"
                    key={product.id}
                    id={`search-option-${index}`}
                    role="option"
                    aria-selected={highlightedIndex === index}
                    onClick={() => {
                      onSelectProduct?.(getProductUrl(product));
                      onClose();
                    }}
                    className={cn(
                      'flex w-full items-center gap-3 px-4 py-2 text-left transition-colors',
                      highlightedIndex === index
                        ? 'bg-store-primary/10 text-store-background-text'
                        : 'hover:bg-store-primary/5'
                    )}
                  >
                    {product.image_small ? (
                      <div
                        data-search-thumbnail=""
                        className="relative size-10 shrink-0 overflow-hidden rounded bg-store-secondary border border-store-border"
                      >
                        <Image
                          src={product.image_small}
                          alt=""
                          fill
                          sizes="40px"
                          className="object-cover"
                          aria-hidden="true"
                        />
                      </div>
                    ) : (
                      <div
                        data-search-thumbnail=""
                        className="flex size-10 items-center justify-center rounded bg-store-secondary text-store-secondary-text"
                      >
                        <Search size={16} />
                      </div>
                    )}
                    <div className="flex-1 overflow-hidden">
                      <div className="truncate font-semibold text-sm text-store-background-text">
                        {product.name}
                      </div>
                      <div className="flex items-center gap-2 text-xs text-store-background-text/75 mt-0.5">
                        {(product.categories?.name || product.category) && (
                          <span className="rounded-full bg-store-secondary px-2 py-0.5 text-[10px] font-medium text-store-secondary-text">
                            {product.categories?.name || product.category}
                          </span>
                        )}
                        <span className="font-bold text-store-primary">
                          <span className="sr-only">Price: </span>
                          {formatCurrencyCompact(product.price)}
                        </span>
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}

            {/* Popular searches */}
            {popularSearches.length > 0 && (
              // biome-ignore lint/a11y/useSemanticElements: role="group" is correct for listbox groups
              <div role="group" aria-labelledby="popular-searches-label">
                <div
                  id="popular-searches-label"
                  className="px-4 py-2 text-[11px] font-bold uppercase tracking-wider text-store-background-text/75 border-t border-store-border mt-2"
                >
                  Popular searches
                </div>
                {popularSearches.map((search, index) => {
                  const optionIndex = suggestions.length + index;
                  return (
                    <button
                      type="button"
                      key={search.search_query}
                      id={`search-option-${optionIndex}`}
                      role="option"
                      aria-selected={highlightedIndex === optionIndex}
                      onClick={() => {
                        onChange(search.search_query);
                        // Match the keyboard path: submit-wired consumers
                        // navigate on activation, so pointer and touch users
                        // are not left on the current page with a closed
                        // popup. Consumers without submission report the
                        // explicit pick through onPopularSearchSelect so the
                        // activation is still tracked once.
                        if (canSubmitSearch) {
                          onSubmitSearch(search.search_query);
                        } else {
                          onPopularSearchSelect?.(search.search_query);
                        }
                        onClose();
                      }}
                      className={cn(
                        'flex w-full items-center gap-3 px-4 py-2 text-left transition-colors',
                        highlightedIndex === optionIndex
                          ? 'bg-store-primary/10 text-store-background-text'
                          : 'hover:bg-store-primary/5'
                      )}
                    >
                      <div className="flex bg-store-secondary rounded-full p-1.5 text-store-secondary-text">
                        <TrendingUp className="size-3.5" aria-hidden="true" />
                      </div>
                      <span className="flex-1 truncate text-sm font-medium text-store-background-text">
                        {search.search_query}
                      </span>
                      {search.search_count > 10 && (
                        <span className="text-[10px] font-medium text-store-secondary-text bg-store-secondary px-1.5 py-0.5 rounded-full">
                          Trending
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
      {!hasResults && canSubmitSearch && hasSuggestionsResponse && (
        <p className="px-4 pt-3 text-sm text-store-background-text/75">
          No suggestions for “{trimmedValue}”
        </p>
      )}
      {loading && (
        <div
          className="border-t border-store-border bg-store-secondary p-2 text-center text-xs font-medium text-store-secondary-text"
          aria-live="polite"
        >
          Searching…
        </div>
      )}
    </div>
  );
}

// Keep lazy product-route defaults below storefront utilities.
const popupStyles = `
@layer components {
[data-search-popup] {
  position:absolute; inset-inline:0; top:100%; margin-top:8px; z-index:50;
  background:var(--store-background, Canvas); color:var(--store-background-text, CanvasText); border-radius:12px; overflow:hidden;
  box-shadow:0 8px 32px color-mix(in srgb, var(--store-background-text) 13%, transparent);
}
[data-search-popup] [role=listbox] > div {
  max-height:min(400px, 48svh); overflow-y:auto; overscroll-behavior:contain;
}
[data-search-popup] button {
  display:flex; align-items:center; gap:12px; width:100%; padding:8px 16px;
  text-align:start; font-size:14px;
}
[data-search-popup] > button {
  justify-content:center; min-height:44px; color:var(--store-primary);
  background:var(--store-secondary);
}
[data-search-popup] button:hover,
[data-search-popup] [role=option][aria-selected=true] {
  background:color-mix(in srgb, var(--store-primary) 10%, transparent);
}
[data-search-popup] [data-search-thumbnail] {
  position:relative; flex:none; width:40px; height:40px; overflow:hidden; border-radius:4px;
}
[data-search-popup] [data-search-thumbnail] + div { min-width:0; }
[data-search-popup] .truncate { overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
[data-search-popup] [role=group] > div:first-child { padding:8px 16px; font-size:11px; }
}
`;
