import { fireEvent, render, screen } from '@testing-library/react';
import type React from 'react';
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
// The carousel fallback image now renders through CdnFormatImage (explicit
// per-format <picture>); surface it as a plain <img> so these tests keep
// asserting carousel behavior, not image internals.
vi.mock('@/components/storefront/cdn-format-image', () => ({
  CdnFormatImage: (props: Record<string, unknown>) => {
    const { fill: _fill, preload: _preload, ...rest } = props;
    return <img {...rest} alt={String(props.alt ?? '')} />;
  },
}));
vi.mock('./deferred-ad-unit', () => ({
  DeferredAdUnit: ({
    placementKey,
    bootDelayMs,
    loadStrategy,
    activateOnInteraction,
    activateOnScroll,
    timeoutMs,
  }: {
    placementKey: string;
    bootDelayMs?: number;
    loadStrategy?: string;
    activateOnInteraction?: boolean;
    activateOnScroll?: boolean;
    timeoutMs?: number;
  }) => (
    <span
      data-activate-on-interaction={String(Boolean(activateOnInteraction))}
      data-activate-on-scroll={String(Boolean(activateOnScroll))}
      data-boot-delay={String(bootDelayMs)}
      data-load-strategy={loadStrategy}
      data-placement={placementKey}
      data-testid="ad-unit"
      data-timeout-ms={String(timeoutMs)}
    />
  ),
}));
vi.mock('./LaunchCarousel', () => ({
  LaunchCarousel: ({
    slides,
  }: {
    slides: Array<{
      kind: string;
      id: string;
      name?: string;
      href?: string;
      priceLabel?: string;
      imageUrl?: string;
      content?: React.ReactNode;
    }>;
  }) => (
    <div data-testid="launch-carousel">
      {slides.map((slide, index) =>
        slide.kind === 'ad' ? (
          <div data-index={index} data-testid="ad-slide" key={slide.id}>
            {slide.content}
          </div>
        ) : (
          <a
            data-image={slide.imageUrl}
            data-index={index}
            href={slide.href}
            key={slide.id}
          >
            {slide.name} {slide.priceLabel}
          </a>
        )
      )}
    </div>
  ),
}));

import type { Product } from '../types';
import { CategoryRecentCarousel } from './CategoryRecentCarousel';

const PRODUCTS = [
  {
    id: '1',
    name: 'Galaxy A27 5G',
    slug: 'galaxy-a27-5g',
    price: '₦50,000',
    image: 'https://cdn.ogabassey.com/a27.avif',
  },
  {
    id: '2',
    name: 'Itel Power 80',
    slug: 'itel-power-80',
    price: '₦173,860',
    image: 'https://cdn.ogabassey.com/power80.avif',
  },
  {
    id: '3',
    name: 'No Image Phone',
    slug: 'no-image-phone',
    price: '₦1,000',
  },
] as unknown as Product[];

describe('CategoryRecentCarousel', () => {
  it('feeds the most recently-added products into the launch carousel as slides', () => {
    render(
      <CategoryRecentCarousel categoryName="Smartphones" products={PRODUCTS} />
    );

    expect(screen.getByTestId('launch-carousel')).toBeInTheDocument();
    const slide = screen.getByRole('link', {
      name: /galaxy a27 5g ₦50,000/i,
    });
    expect(slide).toHaveAttribute('href', '/p/galaxy-a27-5g');
    expect(slide).toHaveAttribute(
      'data-image',
      'https://cdn.ogabassey.com/a27.avif'
    );
  });

  it('omits the banner ad slide before interaction and inserts it on scroll', () => {
    render(
      <CategoryRecentCarousel categoryName="Smartphones" products={PRODUCTS} />
    );

    expect(screen.queryByTestId('ad-slide')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ad-unit')).not.toBeInTheDocument();

    fireEvent.scroll(window);

    const adSlide = screen.getByTestId('ad-slide');
    expect(adSlide).toHaveAttribute('data-index', '1');
    const adUnit = screen.getByTestId('ad-unit');
    expect(adUnit).toHaveAttribute('data-placement', 'CATEGORY_CAROUSEL_BANNER');
    // Omitted from slides until scroll/interaction so passive autoplay never
    // rotates onto a blank ad placeholder, then loaded immediately once mounted.
    expect(adUnit).toHaveAttribute('data-load-strategy', 'immediate');
    expect(adUnit).toHaveAttribute('data-boot-delay', '0');
    expect(adUnit).toHaveAttribute('data-activate-on-interaction', 'false');
    expect(adUnit).toHaveAttribute('data-activate-on-scroll', 'false');
    expect(adUnit).toHaveAttribute('data-timeout-ms', '1');
  });

  it('inserts the banner ad slide after pointer interaction', () => {
    render(
      <CategoryRecentCarousel categoryName="Smartphones" products={PRODUCTS} />
    );

    const initialLinks = screen.getAllByRole('link');
    expect(initialLinks).toHaveLength(2);
    expect(screen.queryByTestId('ad-slide')).not.toBeInTheDocument();

    fireEvent.pointerDown(window);

    expect(screen.getByTestId('ad-slide')).toHaveAttribute('data-index', '1');
    expect(screen.getByTestId('ad-unit')).toHaveAttribute(
      'data-placement',
      'CATEGORY_CAROUSEL_BANNER'
    );
  });

  it('skips products without a usable image', () => {
    render(
      <CategoryRecentCarousel categoryName="Smartphones" products={PRODUCTS} />
    );

    expect(screen.queryByText(/no image phone/i)).not.toBeInTheDocument();
  });

  it('hoists pinned launch slugs and prefers a CDN-backed slide at slide 0', () => {
    const pinnedProducts = [
      {
        id: 'flip8',
        name: 'Samsung Galaxy Z Flip8',
        slug: 'samsung-galaxy-z-flip8',
        price: '₦1,800,000',
        image: 'https://images.samsung.com/flip8.jpg',
      },
      {
        id: 's26fe',
        name: 'Samsung Galaxy S26 FE',
        slug: 'samsung-galaxy-s26-fe',
        price: '₦950,000',
        image:
          'https://cdn.ogabassey.com/core-assets/products/samsung-galaxy-s26-fe-new.avif',
      },
    ] as unknown as Product[];

    render(
      <CategoryRecentCarousel
        categoryName="Smartphones"
        products={pinnedProducts}
      />
    );

    const links = screen.getAllByRole('link');
    expect(links[0]).toHaveAttribute('href', '/p/samsung-galaxy-s26-fe');
    expect(links[1]).toHaveAttribute('href', '/p/samsung-galaxy-z-flip8');
  });

  it('promotes a freshly added category product ahead of older configured pins when created_at is newer than the pin cutoff', () => {
    const productsWithFreshArrival = [
      {
        id: 'fresh-1',
        name: 'Galaxy S27 Ultra',
        slug: 'galaxy-s27-ultra',
        category: 'Smartphones',
        category_slug: 'smartphones',
        created_at: '2026-11-15T10:00:00.000Z',
        price: '₦2,100,000',
        image: 'https://cdn.ogabassey.com/core-assets/products/s27-ultra.avif',
      },
      {
        id: 'pin-1',
        name: 'iPhone Duo',
        slug: 'iphone-duo',
        category: 'Smartphones',
        category_slug: 'smartphones',
        created_at: '2026-10-26T00:00:00.000Z',
        price: '₦3,200,000',
        image: 'https://cdn.ogabassey.com/core-assets/products/iphone-duo.avif',
      },
    ] as unknown as Product[];

    render(
      <CategoryRecentCarousel
        categoryName="Smartphones"
        products={productsWithFreshArrival}
      />
    );

    const links = screen.getAllByRole('link');
    expect(links[0]).toHaveAttribute('href', '/p/galaxy-s27-ultra');
    expect(links[1]).toHaveAttribute('href', '/p/iphone-duo');
  });
});
