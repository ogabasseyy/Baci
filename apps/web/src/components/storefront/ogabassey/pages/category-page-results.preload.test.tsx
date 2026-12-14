import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Product } from '../types';

vi.mock('@/lib/routes', () => ({ asRoute: (p: string) => p }));
vi.mock('../components/deferred-ad-unit', () => ({ DeferredAdUnit: () => null }));
vi.mock('../components/CategoryFiltersSidebar', () => ({
  CategoryFiltersSidebar: () => null,
}));
vi.mock('../components/StorefrontPagination', () => ({
  StorefrontPagination: () => null,
}));
vi.mock('../components/ProductCard', () => ({
  ProductCard: ({
    product,
    imagePriority,
    preloadImage,
  }: {
    product: { name: string };
    imagePriority?: boolean;
    preloadImage?: boolean;
  }) => (
    <article
      aria-label={product.name}
      data-image-priority={String(Boolean(imagePriority))}
      data-preload-image={String(Boolean(preloadImage))}
    />
  ),
}));

import { CategoryPageResults } from './category-page-results';

function buildProduct(id: string, name: string): Product {
  return {
    id,
    name,
    slug: name.toLowerCase().replace(/\s+/g, '-'),
    description: '',
    price: '₦100',
    rawPrice: 100,
    image: '',
    condition: 'New',
  } as Product;
}

function renderResults(
  overrides: Partial<React.ComponentProps<typeof CategoryPageResults>> = {}
) {
  render(
    <CategoryPageResults
      canShowFilters={false}
      showPriceFilter={false}
      filters={{} as never}
      availableOptions={{} as never}
      onFilterChange={vi.fn()}
      onClearFilters={vi.fn()}
      viewMode="grid"
      visibleProducts={[
        buildProduct('a', 'Phone A'),
        buildProduct('b', 'Phone B'),
      ]}
      addedItems={[]}
      onAddToCart={vi.fn()}
      hasKnownProducts={true}
      hasVisibleProducts={true}
      hasActiveFilters={false}
      filteredProductCount={2}
      pageStartIndex={0}
      visibleProductEndIndex={2}
      paginationProductCount={2}
      currentPageNumber={1}
      totalPages={1}
      pageTitle="Smartphones"
      categoryPath="/test-store/smartphones"
      prioritizeFirstRowImages={true}
      {...overrides}
    />
  );
}

describe('CategoryPageResults preload gating', () => {
  it('keeps preloadImage disabled when preloadFirstCard is omitted', () => {
    renderResults();

    expect(screen.getByRole('article', { name: 'Phone A' })).toHaveAttribute(
      'data-preload-image',
      'false'
    );
  });

  it('forwards preloadImage only to index 0 when preloadFirstCard is enabled', () => {
    renderResults({ preloadFirstCard: true });

    expect(screen.getByRole('article', { name: 'Phone A' })).toHaveAttribute(
      'data-preload-image',
      'true'
    );
    expect(screen.getByRole('article', { name: 'Phone B' })).toHaveAttribute(
      'data-preload-image',
      'false'
    );
  });

  it('suppresses first-card preloading when active filters are applied', () => {
    renderResults({ hasActiveFilters: true, preloadFirstCard: true });

    expect(screen.getByRole('article', { name: 'Phone A' })).toHaveAttribute(
      'data-preload-image',
      'false'
    );
  });
});
