import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/image', () => ({
  default: (props: Record<string, unknown>) => {
    const { fill: _fill, ...rest } = props;
    return <img {...rest} alt={String(props.alt ?? '')} />;
  },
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
vi.mock('next/link', () => ({
  default: ({
    children,
    ...props
  }: {
    children: React.ReactNode;
    href: string;
  }) => <a {...props}>{children}</a>,
}));
const mockReducedMotion = vi.hoisted(() => ({ value: false }));
vi.mock('@/hooks/use-reduced-motion', () => ({
  useReducedMotion: () => mockReducedMotion.value,
}));

import { LaunchCarousel, type LaunchSlide } from './LaunchCarousel';

afterEach(() => {
  mockReducedMotion.value = false;
});

const PRODUCT_SLIDES: LaunchSlide[] = [
  {
    kind: 'product',
    id: 'a27',
    name: 'Samsung Galaxy A27 5G Preorder',
    priceLabel: '₦50,000',
    href: '/ogabassey/smartphones/samsung-galaxy-a27-5g',
    imageUrl: 'https://cdn.ogabassey.com/core-assets/products/a27.avif',
    imageAlt: 'Samsung Galaxy A27 5G — Samsung',
    ctaLabel: 'Pre-order now',
  },
  {
    kind: 'product',
    id: 'power80',
    name: 'Itel Power 80',
    priceLabel: '₦173,860',
    href: '/ogabassey/smartphones/itel-power-80-128gb-4gb',
    imageUrl: 'https://cdn.ogabassey.com/core-assets/products/power80.avif',
    imageAlt: 'Itel Power 80 — Itel',
    ctaLabel: 'Shop now',
  },
];

describe('LaunchCarousel', () => {
  it('renders every launch product as a crawlable deep-link with price + CTA in the SSR markup', () => {
    const { container } = render(<LaunchCarousel slides={PRODUCT_SLIDES} />);

    // All product links are present in the DOM (not deferred/hidden from crawlers),
    // even though only one slide is visually active.
    const links = Array.from(container.querySelectorAll('a[href]'));
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '/ogabassey/smartphones/samsung-galaxy-a27-5g',
      '/ogabassey/smartphones/itel-power-80-128gb-4gb',
    ]);
    expect(links.map((a) => a.textContent?.trim())).toEqual([
      'Samsung Galaxy A27 5G Preorder — Pre-order now',
      'Itel Power 80 — Shop now',
    ]);

    expect(screen.getByText('Samsung Galaxy A27 5G Preorder')).toBeDefined();
    expect(screen.getByText('₦50,000')).toBeDefined();
    expect(screen.getByText('Pre-order now')).toBeDefined();
    expect(screen.getByText('Itel Power 80')).toBeDefined();
    expect(screen.getByText('Shop now')).toBeDefined();
  });

  it('gives each product image descriptive alt and lazy/low-priority loading (no LCP steal)', () => {
    const { container } = render(<LaunchCarousel slides={PRODUCT_SLIDES} />);

    const images = Array.from(container.querySelectorAll('img'));
    expect(images).toHaveLength(2);
    expect(images[0].getAttribute('alt')).toBe('Samsung Galaxy A27 5G — Samsung');
    for (const img of images) {
      expect(img.getAttribute('loading')).toBe('lazy');
      expect(img.getAttribute('fetchpriority')).toBe('low');
    }
  });

  it('eager-loads only the first image when prioritizeFirstSlide is set, and labels the region', () => {
    const { container } = render(
      <LaunchCarousel
        prioritizeFirstSlide
        regionLabel="Just in: Smartphones"
        slides={PRODUCT_SLIDES}
      />
    );

    expect(
      screen.getByRole('region', { name: 'Just in: Smartphones' })
    ).toBeInTheDocument();

    const images = Array.from(container.querySelectorAll('img'));
    expect(images[0].getAttribute('loading')).toBe('eager');
    expect(images[0].getAttribute('fetchpriority')).toBe('high');
    // Remaining slides stay lazy/low so only the LCP candidate is prioritized.
    expect(images[1].getAttribute('loading')).toBe('lazy');
    expect(images[1].getAttribute('fetchpriority')).toBe('low');
  });

  it('renders a CSS-only promo slide with no image', () => {
    const promo: LaunchSlide[] = [
      {
        kind: 'promo',
        id: 'sale',
        title: 'Flash Sale',
        subtitle: 'Up to 50% off',
        href: '/ogabassey/products',
        ctaLabel: 'Shop the sale',
      },
    ];

    const { container } = render(<LaunchCarousel slides={promo} />);

    expect(container.querySelectorAll('img')).toHaveLength(0);
    expect(screen.getByText('Flash Sale')).toBeDefined();
    expect(
      screen.getByRole('link', { name: 'Shop the sale' }).getAttribute('href')
    ).toBe('/ogabassey/products');
  });

  it('renders an ad slide content without a PDP link', () => {
    const withAd: LaunchSlide[] = [
      PRODUCT_SLIDES[0],
      {
        kind: 'ad',
        id: 'ad-1',
        content: <div>Sponsored unit</div>,
      },
    ];

    render(<LaunchCarousel slides={withAd} />);

    expect(screen.getByText('Sponsored unit')).toBeInTheDocument();
    // The ad slide must not produce its own deep-link.
    expect(
      screen.queryByRole('link', { name: /advertisement/i })
    ).not.toBeInTheDocument();
  });

  it('renders nothing when there are no slides', () => {
    const { container } = render(<LaunchCarousel slides={[]} />);
    expect(container.firstChild).toBeNull();
  });

  it('exposes a labelled carousel region and supports arrow-key navigation', () => {
    const { container } = render(<LaunchCarousel slides={PRODUCT_SLIDES} />);

    const region = screen.getByRole('region', {
      name: 'Just launched products',
    });

    const visibleIndex = () =>
      Array.from(
        container.querySelectorAll('[aria-roledescription="slide"]')
      ).findIndex((slide) => slide.getAttribute('aria-hidden') === 'false');

    expect(visibleIndex()).toBe(0);
    fireEvent.keyDown(region, { key: 'ArrowRight' });
    expect(visibleIndex()).toBe(1);
    fireEvent.keyDown(region, { key: 'ArrowLeft' });
    expect(visibleIndex()).toBe(0);
  });

  it('preserves the active slide by ID without transition when an earlier slide is inserted', () => {
    const { container, rerender } = render(
      <LaunchCarousel slides={PRODUCT_SLIDES} />
    );

    const region = screen.getByRole('region', {
      name: 'Just launched products',
    });
    const getSlides = () =>
      Array.from(container.querySelectorAll('[aria-roledescription="slide"]'));
    const getTrack = () =>
      region.firstElementChild as HTMLElement | null;

    fireEvent.keyDown(region, { key: 'ArrowRight' });
    expect(getSlides()[1]).toHaveAttribute('aria-hidden', 'false');
    expect(getTrack()).toHaveClass('transition-transform');

    const withAd: LaunchSlide[] = [
      PRODUCT_SLIDES[0],
      { kind: 'ad', id: 'ad-1', content: <div>Sponsored unit</div> },
      PRODUCT_SLIDES[1],
    ];
    rerender(<LaunchCarousel slides={withAd} />);

    const slidesAfterInsert = getSlides();
    expect(slidesAfterInsert[1]).toHaveAttribute('aria-hidden', 'true');
    expect(slidesAfterInsert[2]).toHaveAttribute('aria-hidden', 'false');
    expect(slidesAfterInsert[2]).toHaveTextContent('Itel Power 80');
    expect(getTrack()).not.toHaveClass('transition-transform');

    fireEvent.keyDown(region, { key: 'ArrowRight' });
    expect(getTrack()).toHaveClass('transition-transform');
  });

  it('clears a removed active slide ID so restoring that slide stays on fallback slide 0', () => {
    const { container, rerender } = render(
      <LaunchCarousel slides={PRODUCT_SLIDES} />
    );

    const region = screen.getByRole('region', {
      name: 'Just launched products',
    });
    const getSlides = () =>
      Array.from(container.querySelectorAll('[aria-roledescription="slide"]'));

    fireEvent.keyDown(region, { key: 'ArrowRight' });
    expect(getSlides()[1]).toHaveAttribute('aria-hidden', 'false');

    rerender(<LaunchCarousel slides={[PRODUCT_SLIDES[0]]} />);
    expect(getSlides()[0]).toHaveAttribute('aria-hidden', 'false');

    rerender(<LaunchCarousel slides={PRODUCT_SLIDES} />);
    const restoredSlides = getSlides();
    expect(restoredSlides[0]).toHaveAttribute('aria-hidden', 'false');
    expect(restoredSlides[0]).toHaveTextContent('Samsung Galaxy A27 5G');
    expect(restoredSlides[1]).toHaveAttribute('aria-hidden', 'true');
  });

  it('keeps the progress fill and autoplay timer synchronized when a slide inserts mid-cycle', () => {
    const hadAnimate = 'animate' in HTMLSpanElement.prototype;
    const originalAnimate = HTMLSpanElement.prototype.animate;
    const animateMock = vi.fn(() => ({
      play: vi.fn(),
      pause: vi.fn(),
      cancel: vi.fn(),
    })) as unknown as typeof HTMLSpanElement.prototype.animate;
    (HTMLSpanElement.prototype as { animate?: unknown }).animate = animateMock;
    vi.useFakeTimers();

    try {
      const { container, rerender } = render(
        <LaunchCarousel slides={PRODUCT_SLIDES} />
      );
      const getVisibleText = () =>
        Array.from(
          container.querySelectorAll('[aria-roledescription="slide"]')
        ).find((slide) => slide.getAttribute('aria-hidden') === 'false')
          ?.textContent ?? '';

      act(() => {
        vi.advanceTimersByTime(6000);
      });
      expect(getVisibleText()).toContain('Itel Power 80');
      const callsBeforeInsert = (animateMock as unknown as ReturnType<typeof vi.fn>).mock.calls.length;

      act(() => {
        vi.advanceTimersByTime(3000);
      });
      rerender(
        <LaunchCarousel
          slides={[
            PRODUCT_SLIDES[0],
            { kind: 'ad', id: 'ad-1', content: <div>Sponsored unit</div> },
            PRODUCT_SLIDES[1],
          ]}
        />
      );

      expect(getVisibleText()).toContain('Itel Power 80');
      expect((animateMock as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBe(
        callsBeforeInsert
      );

      act(() => {
        vi.advanceTimersByTime(3000);
      });
      expect(getVisibleText()).toContain('Samsung Galaxy A27 5G');
    } finally {
      vi.useRealTimers();
      if (hadAnimate) {
        HTMLSpanElement.prototype.animate = originalAnimate;
      } else {
        delete (HTMLSpanElement.prototype as { animate?: unknown }).animate;
      }
    }
  });
});
