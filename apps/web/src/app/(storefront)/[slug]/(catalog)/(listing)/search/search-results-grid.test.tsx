import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SEARCH_RESULTS_CARD_IMAGE_SIZES } from '@/components/storefront/ogabassey/components/product-grid-image-sizes';
import { SearchResultsGrid } from './search-results-grid';

vi.mock('../products/product-index-card', () => ({
  ProductIndexCard: ({
    formattedPrice,
    imageFetchPriority,
    imageLoading,
    imagePriority,
    imageSizes,
    product,
  }: {
    formattedPrice: string;
    imageFetchPriority?: 'high' | 'low' | 'auto';
    imageLoading?: 'eager' | 'lazy';
    imagePriority?: boolean;
    imageSizes?: string;
    product: { name: string };
  }) => (
    <article
      data-fetchpriority={imageFetchPriority ?? 'auto'}
      data-loading={imageLoading ?? 'lazy'}
      data-priority={String(Boolean(imagePriority))}
      data-sizes={imageSizes}
      data-price={formattedPrice}
    >
      {product.name}
    </article>
  ),
}));

vi.mock('./search-compare-button', () => ({
  SearchCompareButton: () => null,
}));

describe('SearchResultsGrid', () => {
  it('formats unavailable match prices, prioritizes Row-1 fetchPriority, and preloads only the first OgaBassey card', () => {
    const formatter = new Intl.NumberFormat('en-NG', {
      style: 'currency',
      currency: 'NGN',
    });

    const { container } = render(
      <SearchResultsGrid
        merchantSlug="ogabassey"
        pathPrefix=""
        priceFormatter={formatter}
        products={[
          { id: '1', name: 'Phone A', price: 1000 } as never,
          {
            id: '2',
            name: 'Phone B',
            price: 2000,
            searchMatch: { price: undefined },
          } as never,
          { id: '3', name: 'Phone C', price: 3000 } as never,
          { id: '4', name: 'Phone D', price: 4000 } as never,
          { id: '5', name: 'Phone E', price: 5000 } as never,
        ]}
      />
    );

    const cards = container.querySelectorAll('article');
    expect(cards).toHaveLength(5);
    expect(cards[0]).toHaveAttribute('data-priority', 'true');
    expect(cards[0]).toHaveAttribute('data-fetchpriority', 'high');
    expect(cards[0]).toHaveAttribute('data-loading', 'eager');
    expect(cards[0]).toHaveAttribute(
      'data-sizes',
      SEARCH_RESULTS_CARD_IMAGE_SIZES
    );
    expect(cards[1]).toHaveAttribute('data-priority', 'false');
    expect(cards[1]).toHaveAttribute('data-fetchpriority', 'high');
    expect(cards[1]).toHaveAttribute('data-loading', 'eager');
    expect(cards[1]).toHaveAttribute('data-price', 'Price unavailable');
    expect(cards[2]).toHaveAttribute('data-priority', 'false');
    expect(cards[2]).toHaveAttribute('data-fetchpriority', 'auto');
    expect(cards[2]).toHaveAttribute('data-loading', 'lazy');
    expect(cards[3]).toHaveAttribute('data-priority', 'false');
    expect(cards[3]).toHaveAttribute('data-fetchpriority', 'auto');
    expect(cards[3]).toHaveAttribute('data-loading', 'lazy');
    expect(cards[4]).toHaveAttribute('data-priority', 'false');
    expect(cards[4]).toHaveAttribute('data-fetchpriority', 'auto');
    expect(cards[4]).toHaveAttribute('data-loading', 'lazy');
    expect(screen.getByText('Phone A')).toBeInTheDocument();
  });
});
