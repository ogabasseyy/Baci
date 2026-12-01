import { fireEvent, render, screen, within } from '@testing-library/react';
import type React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

beforeEach(() => {
  // jsdom has no matchMedia; default to "no reduced-motion preference".
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    prefetch,
    ...rest
  }: {
    children: React.ReactNode;
    href: string;
    prefetch?: boolean;
  } & Record<string, unknown>) => (
    <a href={href} data-prefetch={String(prefetch)} {...rest}>
      {children}
    </a>
  ),
}));

// Restore the real 'next/image' module so MobileLcpHeroImage and
// CdnFormatImage call Next.js's real getImageProps instead of the global stub.
vi.mock('next/image', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/image')>();
  return { ...actual };
});

import { HeroMobileCarousel } from './hero-mobile-carousel';
import type { LaunchProductSlide } from './LaunchCarousel';

const SLIDES: LaunchProductSlide[] = [
  {
    kind: 'product',
    id: '1',
    name: 'Samsung Galaxy A27 5G',
    priceLabel: '₦50,000',
    href: '/ogabassey/smartphones/samsung-galaxy-a27-5g',
    imageUrl: 'https://cdn.ogabassey.com/products/a27.avif',
    imageAlt: 'Samsung Galaxy A27 5G',
    ctaLabel: 'Pre-order now',
  },
  {
    kind: 'product',
    id: '2',
    name: 'Itel Power 80',
    priceLabel: '₦60,000',
    href: '/ogabassey/smartphones/itel-power-80-128gb-4gb',
    imageUrl: 'https://cdn.ogabassey.com/products/power80.avif',
    imageAlt: 'Itel Power 80',
    ctaLabel: 'Shop now',
  },
];

describe('HeroMobileCarousel', () => {
  it('renders the first product slide deep-linked to its PDP with prefetch disabled', () => {
    render(<HeroMobileCarousel slides={SLIDES} />);

    expect(screen.getByText('Samsung Galaxy A27 5G')).toBeInTheDocument();
    expect(screen.queryByRole('heading')).toBeNull();
    expect(screen.getByText('₦50,000')).toBeInTheDocument();

    const link = screen.getByRole('link', {
      name: 'Samsung Galaxy A27 5G — Pre-order now',
    });
    expect(link).toHaveAttribute(
      'href',
      '/ogabassey/smartphones/samsung-galaxy-a27-5g'
    );
    expect(link).toHaveAttribute('data-prefetch', 'false');
    // Crawlable anchor text (visually-hidden span), not an empty anchor.
    expect(link).toHaveTextContent('Samsung Galaxy A27 5G — Pre-order now');
  });

  it('serves the first slide image as the eager, high-priority LCP picture', () => {
    const { container } = render(<HeroMobileCarousel slides={SLIDES} />);

    const lcpImg = container.querySelector('picture img');
    expect(lcpImg).toHaveAttribute('fetchpriority', 'high');
  });

  it('renders a capped lazy AVIF picture with 960x540 dimensions when the first slide is not LCP', () => {
    const { container } = render(
      <HeroMobileCarousel prioritizeFirstImage={false} slides={SLIDES} />
    );

    const firstImage = screen.getByRole('img', {
      name: 'Samsung Galaxy A27 5G',
    });
    const picture = firstImage.closest('picture');
    const avifSource = picture?.querySelector('source[type="image/avif"]');
    expect(picture).not.toBeNull();
    expect(avifSource).not.toBeNull();
    expect(avifSource).toHaveAttribute('width', '960');
    expect(avifSource).toHaveAttribute('height', '540');
    expect(avifSource?.getAttribute('srcset')).toContain('384w');
    expect(avifSource?.getAttribute('srcset')).toContain('750w');
    expect(avifSource?.getAttribute('srcset')).not.toContain('256w');
    expect(avifSource?.getAttribute('srcset')).not.toContain('1080w');

    expect(firstImage).toHaveAttribute('width', '960');
    expect(firstImage).toHaveAttribute('height', '540');
    expect(firstImage).toHaveAttribute('loading', 'lazy');
    expect(firstImage).not.toHaveAttribute('fetchpriority', 'high');
    expect(container.querySelectorAll('picture')).toHaveLength(1);
  });

  it('shows the progress-bar slide controls when there are multiple slides', () => {
    render(<HeroMobileCarousel slides={SLIDES} />);

    expect(
      screen.getByRole('group', { name: /hero carousel slide controls/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /go to hero slide 2/i })
    ).toBeInTheDocument();
  });

  it('defers inactive non-LCP slides and renders a capped 960x540 AVIF picture when selected', () => {
    render(<HeroMobileCarousel slides={SLIDES} />);

    expect(
      screen.queryByRole('img', { name: 'Itel Power 80' })
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /go to hero slide 2/i }));

    const secondImage = screen.getByRole('img', { name: 'Itel Power 80' });
    const avifSource = secondImage
      .closest('picture')
      ?.querySelector('source[type="image/avif"]');
    expect(avifSource).not.toBeNull();
    expect(avifSource).toHaveAttribute('width', '960');
    expect(avifSource).toHaveAttribute('height', '540');
    expect(avifSource?.getAttribute('srcset')).toContain('384w');
    expect(avifSource?.getAttribute('srcset')).toContain('750w');
    expect(avifSource?.getAttribute('srcset')).not.toContain('1080w');
    expect(secondImage).toHaveAttribute('width', '960');
    expect(secondImage).toHaveAttribute('height', '540');
    expect(secondImage).toHaveAttribute('loading', 'lazy');
    expect(secondImage).not.toHaveAttribute('fetchpriority', 'high');
  });

  it('omits the dot controls for a single slide', () => {
    render(<HeroMobileCarousel slides={[SLIDES[0]]} />);

    expect(
      screen.queryByRole('group', { name: /hero carousel slide controls/i })
    ).toBeNull();
  });

  it('keeps an invisible controls slot for a single slide (fallback parity)', () => {
    // The streaming reserve fallback bets on a multi-slide hero; the
    // resolved single-slide hero keeps the same row slot invisibly so the
    // fallback-to-content swap moves nothing.
    const { container } = render(<HeroMobileCarousel slides={[SLIDES[0]]} />);

    const slot = container.querySelector(
      '[data-ogabassey-mobile-controls-skeleton="reserved"]'
    );
    expect(slot).not.toBeNull();
    expect(slot).toHaveClass('invisible');
  });

  it('keeps the hero media inside the clipped carousel panel', () => {
    render(<HeroMobileCarousel slides={SLIDES} />);

    const carouselPanel = screen.getByRole('region', {
      name: /featured launch product carousel/i,
    });
    within(carouselPanel).getByRole('link', {
      name: 'Samsung Galaxy A27 5G — Pre-order now',
    });
    within(carouselPanel).getByRole('img', {
      name: 'Samsung Galaxy A27 5G',
    });
  });

  it('returns null when there are no slides', () => {
    const { container } = render(<HeroMobileCarousel slides={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
