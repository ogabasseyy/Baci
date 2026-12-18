import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/components/storefront/cdn-format-image', () => ({
  CdnFormatImage: (props: Record<string, unknown>) => {
    const { fill: _fill, maxSrcSetWidth, preload, ...rest } = props;
    return (
      <img
        {...rest}
        alt={String(props.alt ?? '')}
        data-max-srcset-width={
          typeof maxSrcSetWidth === 'number'
            ? String(maxSrcSetWidth)
            : undefined
        }
        data-preload={String(Boolean(preload))}
      />
    );
  },
}));

import type { LaunchProductSlide } from './LaunchCarousel';
import { CATEGORY_CAROUSEL_IMAGE_SIZES } from './product-grid-image-sizes';
import { ProductSlideBody } from './product-slide-body';

const PRODUCT: LaunchProductSlide = {
  kind: 'product',
  id: 'p1',
  name: 'Galaxy A27 5G',
  priceLabel: '₦50,000',
  href: '/ogabassey/smartphones/a27',
  imageUrl: 'https://cdn.ogabassey.com/a27.avif',
  imageAlt: 'Galaxy A27 5G — Samsung',
  ctaLabel: 'Pre-order now',
};

describe('ProductSlideBody', () => {
  it('renders the name, price, CTA and a lazy, descriptive image', () => {
    render(<ProductSlideBody slide={PRODUCT} />);

    expect(screen.getByText('Galaxy A27 5G')).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Galaxy A27 5G' })
    ).not.toBeInTheDocument();
    expect(screen.getByText('₦50,000')).toBeInTheDocument();
    expect(screen.getByText('Pre-order now')).toBeInTheDocument();

    const image = screen.getByRole('img', { name: 'Galaxy A27 5G — Samsung' });
    expect(image).toHaveAttribute('src', 'https://cdn.ogabassey.com/a27.avif');
    expect(image).toHaveAttribute('loading', 'lazy');
    expect(image).toHaveAttribute('fetchpriority', 'low');
    expect(image).toHaveAttribute('width', '560');
    expect(image).toHaveAttribute('height', '256');
    expect(image).toHaveAttribute('data-max-srcset-width', '1920');
    expect(image).toHaveAttribute('data-preload', 'false');
    expect(image).toHaveClass('h-full', 'w-full', 'object-contain', 'p-2');
    expect(image.parentElement).toHaveClass(
      'col-span-2',
      'h-full',
      'min-h-0',
      'overflow-hidden'
    );
    // Uses the calibrated responsive sizes ladder so <=480px phones pick 384w AVIF.
    expect(image).toHaveAttribute('sizes', CATEGORY_CAROUSEL_IMAGE_SIZES);
  });

  it('eager/high-priorities the image when marked as priority (LCP candidate)', () => {
    render(<ProductSlideBody priority slide={PRODUCT} />);

    const image = screen.getByRole('img', { name: 'Galaxy A27 5G — Samsung' });
    expect(image).toHaveAttribute('loading', 'eager');
    expect(image).toHaveAttribute('fetchpriority', 'high');
    expect(image).toHaveAttribute('data-preload', 'true');
  });

  it('keeps eager/high priority while suppressing preload when preload={false}', () => {
    render(<ProductSlideBody priority preload={false} slide={PRODUCT} />);

    const image = screen.getByRole('img', { name: 'Galaxy A27 5G — Samsung' });
    expect(image).toHaveAttribute('loading', 'eager');
    expect(image).toHaveAttribute('fetchpriority', 'high');
    expect(image).toHaveAttribute('data-preload', 'false');
  });
});
