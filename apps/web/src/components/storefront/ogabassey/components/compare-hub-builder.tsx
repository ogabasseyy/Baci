'use client';

import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { CurrencyConfig } from '@/lib/currency';
import type { Product } from '../types';
import { toComparisonProduct } from './to-comparison-product';
import { useComparisonProductSearch } from './use-comparison-product-search';

const ComparisonTable = lazy(() =>
  import('./ProductComparisonTable').then(({ ProductComparisonTable }) => ({
    default: ProductComparisonTable,
  }))
);
const EMPTY_PRODUCTS: Product[] = [];

export interface CompareHubBuilderProps {
  merchantId: string;
  categorySlug?: string;
  currency: CurrencyConfig;
}

export function CompareHubBuilder({
  merchantId,
  categorySlug,
  currency,
}: CompareHubBuilderProps) {
  const [devices, setDevices] = useState<[Product | null, Product | null]>([
    null,
    null,
  ]);
  const [slot, setSlot] = useState<0 | 1 | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const otherDevice = slot === null ? null : devices[slot === 0 ? 1 : 0];
  const [firstProduct, secondProduct] = devices;

  useEffect(() => {
    if (slot !== null) inputRef.current?.focus();
  }, [slot]);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const search = useComparisonProductSearch({
    mainProduct: {
      id: otherDevice?.id ?? '',
      merchantId,
      categorySlug: categorySlug ?? otherDevice?.categorySlug,
    },
    comparisonProducts: EMPTY_PRODUCTS,
  });
  const formatter = new Intl.NumberFormat(currency.locale, {
    style: 'currency',
    currency: currency.code,
  });

  return (
    <section
      aria-label="Start a comparison"
      className="compare-guide mt-6 min-w-0 p-4 sm:p-6"
    >
      <h2 ref={headingRef} tabIndex={-1} className="text-xl font-semibold">
        Start a comparison
      </h2>
      {firstProduct && secondProduct ? (
        <>
          <div className="my-3 flex flex-wrap items-center justify-between gap-x-4">
            <p className="text-sm">
              Compare specifications and listed prices side by side.
            </p>
            <button
              type="button"
              className="min-h-11 text-sm font-semibold underline"
              onClick={() => {
                setDevices([null, null]);
                headingRef.current?.focus();
              }}
            >
              Start over
            </button>
          </div>
          <p className="mb-3 text-sm lg:hidden">
            Swipe the table to see more columns.
          </p>
          <Suspense fallback={<p role="status">Loading comparison…</p>}>
            <ComparisonTable
              mainProduct={firstProduct}
              initialComparisonProduct={secondProduct}
              showAddProductAction
            />
          </Suspense>
        </>
      ) : (
        <>
          <div className="mt-4 grid grid-cols-2 gap-3">
            {([0, 1] as const).map((index) => (
              <button
                key={index}
                type="button"
                aria-label={`Device ${index + 1}: ${devices[index]?.name ?? 'Select device'}`}
                aria-pressed={slot === index}
                className="flex min-h-24 min-w-0 flex-col items-start justify-center gap-1 rounded-xl border border-store-border bg-store-background px-3 py-3 text-left text-sm aria-pressed:border-store-primary sm:px-5"
                onClick={() => {
                  search.resetSearch();
                  setSlot(index);
                  inputRef.current?.focus();
                }}
              >
                <span className="text-xs text-store-background-text/70">
                  Device {index + 1}
                </span>
                <strong className="break-words">
                  {devices[index]?.name ?? 'Select device'}
                </strong>
                {devices[index] && <span>{devices[index].price}</span>}
              </button>
            ))}
          </div>
          {slot !== null && (
            <>
              <label className="mt-3 block max-w-xl text-sm font-medium">
                Search for device {slot + 1}
                <input
                  ref={inputRef}
                  type="search"
                  className="mt-2 min-h-12 w-full rounded-xl border border-store-border bg-store-background px-4 text-base"
                  placeholder="Search by product name"
                  value={search.query}
                  onChange={(event) =>
                    search.handleQueryChange(event.target.value)
                  }
                />
              </label>
              {search.loading && (
                <p role="status" className="mt-3 text-sm">
                  Searching products…
                </p>
              )}
              {search.searchError && (
                <p role="alert" className="mt-3 text-sm">
                  {search.searchError}
                </p>
              )}
              {!search.loading &&
                !search.searchError &&
                search.query.trim().length >= 2 &&
                search.results.length === 0 && (
                  <p role="status" className="mt-3 text-sm">
                    No matching products.
                  </p>
                )}
              {search.results.length > 0 && (
                <ul className="mt-3 max-w-xl divide-y divide-store-border">
                  {search.results.map((product) => (
                    <li key={product.id}>
                      <button
                        type="button"
                        className="flex min-h-11 w-full flex-wrap items-center justify-between gap-x-3 rounded-lg px-2 py-2 text-left text-sm hover:bg-store-background"
                        onClick={() => {
                          const chosen = toComparisonProduct(
                            product,
                            formatter.format,
                            merchantId
                          );
                          setDevices(
                            slot === 0
                              ? [chosen, secondProduct]
                              : [firstProduct, chosen]
                          );
                          setSlot(null);
                          search.resetSearch();
                          headingRef.current?.focus();
                        }}
                      >
                        <span className="font-semibold">{product.name}</span>
                        <span>{formatter.format(product.price)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
