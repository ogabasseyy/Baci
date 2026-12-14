import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/hooks/use-merchant-client', () => ({
  useMerchantSafe: () => ({ basePath: '' }),
}));
vi.mock('@/lib/product-url', () => ({
  getProductUrl: (product: { slug?: string }) => `/p/${product.slug}`,
}));
vi.mock('next/image', () => ({
  default: (props: Record<string, unknown>) => {
    const { fill: _fill, ...rest } = props;
    return <img {...rest} alt={String(props.alt ?? '')} />;
  },
}));
vi.mock('@/components/storefront/cdn-format-image', () => ({
  CdnFormatImage: (props: Record<string, unknown>) => {
    const { fill: _fill, preload, ...rest } = props;
    return (
      <img
        {...rest}
        alt={String(props.alt ?? '')}
        data-preload={String(Boolean(preload))}
      />
    );
  },
}));
vi.mock('./deferred-ad-unit', () => ({ DeferredAdUnit: () => null }));
vi.mock('./LaunchCarousel', () => ({ LaunchCarousel: () => null }));

import type { Product } from '../types';
import { CategoryRecentCarousel } from './CategoryRecentCarousel';

const NO_IMAGE_PRODUCTS = [
  { id: '9', name: 'NoImg', slug: 'x', price: '₦1' },
] as unknown as Product[];

describe('CategoryRecentCarousel fallback artwork preload', () => {
  it('preloads the category artwork fallback banner when prioritized', () => {
    render(
      <CategoryRecentCarousel
        categoryImage="https://cdn.ogabassey.com/category-smartphones.avif"
        categoryName="Smartphones"
        products={NO_IMAGE_PRODUCTS}
      />
    );

    const banner = screen.getByRole('img', { name: 'Smartphones' });
    expect(banner).toHaveAttribute('loading', 'eager');
    expect(
      banner.getAttribute('fetchPriority') ?? banner.getAttribute('fetchpriority')
    ).toBe('high');
    expect(banner).toHaveAttribute('data-preload', 'true');
  });

  it('preserves eager/high loading while suppressing preload when preloadLeadImage={false}', () => {
    render(
      <CategoryRecentCarousel
        categoryImage="https://cdn.ogabassey.com/category-smartphones.avif"
        categoryName="Smartphones"
        preloadLeadImage={false}
        products={NO_IMAGE_PRODUCTS}
      />
    );

    const banner = screen.getByRole('img', { name: 'Smartphones' });
    expect(banner).toHaveAttribute('loading', 'eager');
    expect(
      banner.getAttribute('fetchPriority') ?? banner.getAttribute('fetchpriority')
    ).toBe('high');
    expect(banner).toHaveAttribute('data-preload', 'false');
  });
});
