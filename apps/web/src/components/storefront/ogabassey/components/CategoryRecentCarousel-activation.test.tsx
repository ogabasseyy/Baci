import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/hooks/use-merchant-client', () => ({
  useMerchantSafe: () => ({ basePath: '' }),
}));
vi.mock('@/lib/product-url', () => ({
  getProductUrl: (product: { slug?: string }) => `/p/${product.slug}`,
}));
vi.mock('@/hooks/use-reduced-motion', () => ({
  useReducedMotion: () => false,
}));
vi.mock('next/image', () => ({
  default: (props: Record<string, unknown>) => {
    const { fill: _fill, ...rest } = props;
    return <img {...rest} alt={String(props.alt ?? '')} />;
  },
}));
vi.mock('next/link', () => ({
  default: ({
    children,
    prefetch: _prefetch,
    ...props
  }: {
    children: React.ReactNode;
    href: string;
    prefetch?: boolean;
  }) => <a {...props}>{children}</a>,
}));
vi.mock('@/components/storefront/cdn-format-image', () => ({
  CdnFormatImage: (props: Record<string, unknown>) => {
    const {
      fill: _fill,
      maxSrcSetWidth: _maxSrcSetWidth,
      preload: _preload,
      ...rest
    } = props;
    return <img {...rest} alt={String(props.alt ?? '')} />;
  },
}));
vi.mock('./deferred-ad-unit', () => ({
  DeferredAdUnit: ({ placementKey }: { placementKey: string }) => (
    <span data-placement={placementKey} data-testid="ad-unit" />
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
    name: 'Pixel 10',
    slug: 'pixel-10',
    price: '₦900,000',
    image: 'https://cdn.ogabassey.com/pixel10.avif',
  },
] as unknown as Product[];

function getVisibleSlide(container: HTMLElement) {
  return Array.from(
    container.querySelectorAll('[aria-roledescription="slide"]')
  ).find((slide) => slide.getAttribute('aria-hidden') === 'false');
}

describe('CategoryRecentCarousel real LaunchCarousel activation', () => {
  it.each([
    ['scroll', () => fireEvent.scroll(window)],
    ['pointerDown', () => fireEvent.pointerDown(window)],
  ])(
    'keeps the autoplay-advanced second product visible when %s activates the ad',
    (_triggerName, triggerActivation) => {
      vi.useFakeTimers();
      try {
        const { container } = render(
          <CategoryRecentCarousel categoryName="Smartphones" products={PRODUCTS} />
        );

        expect(screen.queryByTestId('ad-unit')).not.toBeInTheDocument();

        act(() => {
          vi.advanceTimersByTime(6000);
        });

        expect(screen.queryByTestId('ad-unit')).not.toBeInTheDocument();
        expect(getVisibleSlide(container)).toHaveTextContent('Itel Power 80');

        act(() => {
          triggerActivation();
        });

        const slides = container.querySelectorAll('[aria-roledescription="slide"]');
        expect(screen.getByTestId('ad-unit')).toBeInTheDocument();
        expect(slides[1]).toHaveAttribute('aria-hidden', 'true');
        expect(slides[1]).toContainElement(screen.getByTestId('ad-unit'));
        expect(getVisibleSlide(container)).toHaveTextContent('Itel Power 80');
      } finally {
        vi.useRealTimers();
      }
    }
  );

  it('suppresses ad activation when disableAdWhenSelectorPresent matches before or after mount', async () => {
    const marker = document.createElement('div');
    marker.setAttribute('data-category-listing-filtered', '');
    document.body.appendChild(marker);

    try {
      const { unmount } = render(
        <CategoryRecentCarousel
          categoryName="Smartphones"
          disableAdWhenSelectorPresent="[data-category-listing-filtered]"
          products={PRODUCTS}
        />
      );

      act(() => {
        fireEvent.scroll(window);
        fireEvent.pointerDown(window);
      });

      expect(screen.queryByTestId('ad-unit')).not.toBeInTheDocument();
      unmount();
    } finally {
      marker.remove();
    }

    const { unmount } = render(
      <CategoryRecentCarousel
        categoryName="Smartphones"
        disableAdWhenSelectorPresent="[data-category-listing-filtered]"
        products={PRODUCTS}
      />
    );

    const lateMarker = document.createElement('div');
    lateMarker.setAttribute('data-category-listing-filtered', '');

    try {
      await act(async () => {
        document.body.appendChild(lateMarker);
        await Promise.resolve();
      });
      act(() => {
        fireEvent.pointerDown(window);
      });

      expect(screen.queryByTestId('ad-unit')).not.toBeInTheDocument();
      unmount();
    } finally {
      lateMarker.remove();
    }
  });

  it('scopes disableAdWhenSelectorPresent to the active disableAdScopeSelector container', async () => {
    const inactiveShell = document.createElement('div');
    inactiveShell.setAttribute('data-category-page-shell', '');
    const inactiveMarker = document.createElement('div');
    inactiveMarker.setAttribute('data-category-listing-filtered', '');
    inactiveShell.appendChild(inactiveMarker);
    document.body.appendChild(inactiveShell);

    try {
      const { container, unmount } = render(
        <div data-category-page-shell="">
          <CategoryRecentCarousel
            categoryName="Smartphones"
            disableAdScopeSelector="[data-category-page-shell]"
            disableAdWhenSelectorPresent="[data-category-listing-filtered]"
            products={PRODUCTS}
          />
        </div>
      );

      act(() => {
        fireEvent.pointerDown(window);
      });

      expect(screen.getByTestId('ad-unit')).toBeInTheDocument();

      const activeShell = container.querySelector('[data-category-page-shell]');
      const activeMarker = document.createElement('div');
      activeMarker.setAttribute('data-category-listing-filtered', '');

      await act(async () => {
        activeShell?.appendChild(activeMarker);
        await Promise.resolve();
      });

      expect(screen.queryByTestId('ad-unit')).not.toBeInTheDocument();
      unmount();
    } finally {
      inactiveShell.remove();
    }
  });
});
