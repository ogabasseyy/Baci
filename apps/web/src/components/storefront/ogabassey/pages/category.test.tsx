import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/image', () => ({ default: () => 'img' }));
vi.mock('next/link', () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('next/navigation', () => ({
  useRouter: vi.fn(() => ({ push: vi.fn() })),
  useSearchParams: vi.fn(() => new URLSearchParams()),
}));
vi.mock('@/hooks/cart', () => ({
  useCart: () => ({ addToCart: vi.fn() }),
}));
vi.mock('../components/BannerCarousel', () => ({
  BannerCarousel: () => <div data-testid="banner-carousel" />,
}));
vi.mock('../components/CategoryFiltersSidebar', () => ({
  CategoryFiltersSidebar: () => <aside aria-label="Category filters" />,
}));
vi.mock('../components/ProductCard', () => ({
  ProductCard: ({ product }: { product: { name: string } }) => (
    <article>{product.name}</article>
  ),
}));
vi.mock('../components/deferred-ad-unit', () => ({
  DeferredAdUnit: ({
    placementKey,
    slotInstance,
    activateOnInteraction,
    activateOnScroll,
    timeoutMs,
  }: {
    placementKey: string;
    slotInstance?: string;
    activateOnInteraction?: boolean;
    activateOnScroll?: boolean;
    timeoutMs?: number;
  }) => (
    <div
      data-activate-on-interaction={String(Boolean(activateOnInteraction))}
      data-activate-on-scroll={String(Boolean(activateOnScroll))}
      data-placement={placementKey}
      data-slot-instance={slotInstance}
      data-testid="preview-category-ad-unit"
      data-timeout-ms={String(timeoutMs)}
    />
  ),
}));

import { OgabasseyV2CategoryPage } from './category';

describe('OgabasseyV2CategoryPage', () => {
  beforeEach(() => {
    window.scrollTo = vi.fn();
  });

  it('defers SIDEBAR_HALF_PAGE until interaction or scroll when matching products are visible', () => {
    render(<OgabasseyV2CategoryPage categoryName="All" />);

    const ads = screen.getAllByTestId('preview-category-ad-unit');
    const sidebarAd = ads.find(
      (ad) =>
        ad.getAttribute('data-placement') === 'SIDEBAR_HALF_PAGE' &&
        ad.getAttribute('data-slot-instance') === 'category-sidebar'
    );
    expect(sidebarAd).toBeDefined();
    expect(sidebarAd).toHaveAttribute('data-activate-on-interaction', 'true');
    expect(sidebarAd).toHaveAttribute('data-activate-on-scroll', 'true');
    expect(sidebarAd).toHaveAttribute('data-timeout-ms', '0');

    const gridMpu = ads.find(
      (ad) =>
        ad.getAttribute('data-placement') === 'PRODUCT_GRID_MPU' &&
        ad.getAttribute('data-slot-instance') === 'category-6'
    );
    expect(gridMpu).toBeDefined();
    expect(gridMpu).toHaveAttribute('data-activate-on-interaction', 'true');
    expect(gridMpu).toHaveAttribute('data-activate-on-scroll', 'true');
    expect(gridMpu).toHaveAttribute('data-timeout-ms', '0');
  });

  it('defers in-feed PRODUCT_GRID_MPU placements in list mode', () => {
    render(<OgabasseyV2CategoryPage categoryName="All" />);

    fireEvent.click(screen.getByRole('button', { name: 'List view' }));

    const ads = screen.getAllByTestId('preview-category-ad-unit');
    for (const slotInstance of ['category-4', 'category-8']) {
      const listMpu = ads.find(
        (ad) =>
          ad.getAttribute('data-placement') === 'PRODUCT_GRID_MPU' &&
          ad.getAttribute('data-slot-instance') === slotInstance
      );
      expect(listMpu).toBeDefined();
      expect(listMpu).toHaveAttribute('data-activate-on-interaction', 'true');
      expect(listMpu).toHaveAttribute('data-activate-on-scroll', 'true');
      expect(listMpu).toHaveAttribute('data-timeout-ms', '0');
    }
  });

  it('omits SIDEBAR_HALF_PAGE when no products match the category', () => {
    render(<OgabasseyV2CategoryPage categoryName="NonexistentCategory999" />);

    expect(screen.getByText('No products found')).toBeInTheDocument();
    expect(
      screen.queryByTestId('preview-category-ad-unit')
    ).not.toBeInTheDocument();
  });
});
