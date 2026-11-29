import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SearchResultsGrid } from './search-results-grid';

vi.mock('../products/product-index-card', () => ({
  ProductIndexCard: ({
    formattedPrice,
    imagePriority,
    product,
  }: {
    formattedPrice: string;
    imagePriority?: boolean;
    product: { name: string };
  }) => (
    <article
      data-priority={String(Boolean(imagePriority))}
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
  it('formats unavailable match prices and prioritizes the first two OgaBassey images', () => {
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
        ]}
      />
    );

    const cards = container.querySelectorAll('article');
    expect(cards).toHaveLength(3);
    expect(cards[0]).toHaveAttribute('data-priority', 'true');
    expect(cards[1]).toHaveAttribute('data-priority', 'true');
    expect(cards[1]).toHaveAttribute('data-price', 'Price unavailable');
    expect(cards[2]).toHaveAttribute('data-priority', 'false');
    expect(screen.getByText('Phone A')).toBeInTheDocument();
  });
});
