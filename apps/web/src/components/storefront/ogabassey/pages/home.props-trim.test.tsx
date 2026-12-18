import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Product } from '../types';

const mockHomeProductGrid = vi.hoisted(() =>
  vi.fn(
    (props: {
      currency?: { code: string; locale: string; symbol: string };
      homeSort?: string;
      merchantId?: string;
      products?: Product[];
      remainingProductIds?: string[];
      storeSlug?: string;
      totalProductCount?: number;
    }) => (
      <div data-testid="mounted-grid">
        {props.products?.length ?? 0} of {props.totalProductCount ?? 0}
      </div>
    )
  )
);

vi.mock('next/link', () => import('./home-link.test-support'));

vi.mock('../redesign/access-home-hero', () => ({
  Hero: () => <section aria-label="Launch hero" />,
}));

vi.mock('../components/deferred-ad-unit', () => ({
  DeferredAdUnit: () => null,
}));

vi.mock('../components/HomeProductGrid', () => ({
  HomeProductGrid: (props: Record<string, unknown>) =>
    mockHomeProductGrid(props as Parameters<typeof mockHomeProductGrid>[0]),
}));

import { OgabasseyHomePage } from './home';

function makeProducts(count: number): Product[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: `prod-${idx + 1}`,
    name: `Smartphone ${idx + 1}`,
    price: '₦100,000',
    image: `/p${idx + 1}.jpg`,
    category: 'Smartphones',
    slug: `smartphone-${idx + 1}`,
  }));
}

describe('OgabasseyHomePage props trim', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('serializes only the initial 8 products to HomeProductGridGate while preserving totalProductCount', async () => {
    const twentyFourProducts = makeProducts(24);
    const currency = { code: 'GHS', symbol: '₵', locale: 'en-GH' };

    render(
      <OgabasseyHomePage
        basePath="/ogabassey"
        currency={currency}
        homeSort="price-desc"
        merchantId="11111111-1111-4111-8111-111111111111"
        storeSlug="ogabassey"
        products={twentyFourProducts}
        renderHero={false}
      />
    );

    expect(screen.getByText('Showing 8 of 24 products')).toBeInTheDocument();

    fireEvent(window, new window.Event('pointerdown'));
    fireEvent(window, new window.Event('click'));

    await waitFor(() => {
      expect(mockHomeProductGrid).toHaveBeenCalledOnce();
    });

    const passedProps = mockHomeProductGrid.mock.calls[0]?.[0];
    expect(passedProps?.products).toHaveLength(8);
    expect(passedProps?.totalProductCount).toBe(24);
    expect(passedProps?.currency).toEqual(currency);
    expect(passedProps?.homeSort).toBe('price-desc');
    expect(passedProps?.remainingProductIds).toHaveLength(16);
    expect(passedProps?.remainingProductIds?.[0]).toBe('prod-9');
    expect(passedProps?.merchantId).toBe(
      '11111111-1111-4111-8111-111111111111'
    );
  });

  it('keeps all supplied products when both merchantId and storeSlug are omitted', async () => {
    const tenProducts = makeProducts(10);

    render(<OgabasseyHomePage products={tenProducts} renderHero={false} />);

    expect(screen.getByText('Showing 8 of 10 products')).toBeInTheDocument();

    fireEvent(window, new window.Event('pointerdown'));
    fireEvent(window, new window.Event('click'));

    await waitFor(() => {
      expect(mockHomeProductGrid).toHaveBeenCalledOnce();
    });

    const passedProps = mockHomeProductGrid.mock.calls[0]?.[0];
    expect(passedProps?.products).toHaveLength(10);
    expect(passedProps?.totalProductCount).toBe(10);
  });
});
