import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { createTestProduct } from './HomeProductGrid.test-utils';

vi.mock('@baci/shared/storefront', () => ({
  prioritizeSmartphoneProducts: vi.fn((products: unknown[]) => products),
}));

vi.mock('next/link', () => ({
  default: ({
    children,
    prefetch,
    ...props
  }: {
    children: ReactNode;
    href: string;
    prefetch?: boolean;
  }) => (
    <a data-prefetch={String(prefetch)} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('next/dynamic', () => ({
  default: () => () => null,
}));

vi.mock('./deferred-ad-unit', () => ({
  DeferredAdUnit: () => <div data-testid="deferred-ad" />,
}));

vi.mock('./HomeProductGridCard', () => ({
  HomeProductGridCard: ({ product }: { product: { name: string } }) => (
    <article>{product.name}</article>
  ),
}));

import { HomeProductGrid } from './HomeProductGrid';

describe('HomeProductGrid remote Load More pagination', () => {
  it('fetches additional products when trimmed initial slice is less than totalProductCount', async () => {
    const initial8 = Array.from({ length: 8 }, (_, index) =>
      createTestProduct(index + 1)
    );
    const full12 = Array.from({ length: 12 }, (_, index) =>
      createTestProduct(index + 1)
    );
    let resolveFetch!: (products: typeof full12) => void;
    const fetchMoreProducts = vi.fn(
      () =>
        new Promise<typeof full12>((resolve) => {
          resolveFetch = resolve;
        })
    );

    render(
      <HomeProductGrid
        merchantId="11111111-1111-4111-8111-111111111111"
        storeSlug="ogabassey"
        products={initial8}
        totalProductCount={12}
        fetchMoreProducts={fetchMoreProducts}
      />
    );

    expect(screen.getAllByRole('article')).toHaveLength(8);
    expect(screen.getByText('Showing 8 of 12 products')).toBeInTheDocument();

    const loadMoreBtn = screen.getByRole('button', {
      name: /load more products/i,
    });
    fireEvent.click(loadMoreBtn);

    expect(loadMoreBtn).toBeDisabled();
    expect(loadMoreBtn).toHaveAttribute('aria-busy', 'true');
    expect(fetchMoreProducts).toHaveBeenCalledOnce();

    await act(async () => {
      resolveFetch(full12);
      await Promise.resolve();
    });

    expect(screen.getAllByRole('article')).toHaveLength(12);
    expect(screen.getByText('Product 12')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /load more/i })
    ).not.toBeInTheDocument();
  });

  it('surfaces a user-visible role=status error and forwards explicit currency across retries', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const initial8 = Array.from({ length: 8 }, (_, index) =>
      createTestProduct(index + 1)
    );
    const full12 = Array.from({ length: 12 }, (_, index) =>
      createTestProduct(index + 1)
    );
    const currency = { code: 'USD', symbol: '$', locale: 'en-US' };
    const fetchMoreProducts = vi
      .fn()
      .mockRejectedValueOnce(new Error('network timeout'))
      .mockResolvedValueOnce(full12);

    render(
      <HomeProductGrid
        currency={currency}
        merchantId="11111111-1111-4111-8111-111111111111"
        storeSlug="ogabassey"
        products={initial8}
        totalProductCount={12}
        fetchMoreProducts={fetchMoreProducts}
      />
    );

    const loadMoreBtn = screen.getByRole('button', {
      name: /load more products/i,
    });
    await act(async () => {
      fireEvent.click(loadMoreBtn);
      await Promise.resolve();
    });

    expect(fetchMoreProducts).toHaveBeenCalledWith(
      expect.objectContaining({ currency })
    );
    expect(screen.getByRole('status')).toHaveTextContent(
      'Unable to load more products. Please try again.'
    );
    expect(screen.getByRole('status')).toHaveClass(
      'text-[var(--store-danger-text,hsl(var(--destructive)))]'
    );
    expect(loadMoreBtn).toBeEnabled();
    expect(screen.getByText('Showing 8 of 12 products')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(loadMoreBtn);
      await Promise.resolve();
    });

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getAllByRole('article')).toHaveLength(12);
    consoleSpy.mockRestore();
  });
});
