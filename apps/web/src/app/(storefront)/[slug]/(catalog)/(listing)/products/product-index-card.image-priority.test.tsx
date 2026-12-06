import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { STOREFRONT_PRODUCT_CARD_IMAGE_DIMENSION } from '@/components/storefront/ogabassey/components/product-grid-image-sizes';

vi.mock('next/image', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/image')>();
  return { ...actual };
});

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    'aria-label': label,
  }: {
    children: ReactNode;
    href: string;
    'aria-label'?: string;
  }) => (
    <a href={href} aria-label={label}>
      {children}
    </a>
  ),
}));

import {
  PRODUCT_INDEX_CARD_IMAGE_SIZES,
  ProductIndexCard,
} from './product-index-card';
import { makeProduct } from './product-index-card.test-fixtures';

describe('ProductIndexCard imagePriority and CDN format negotiation', () => {
  it('renders an AVIF source, explicit 280x280 dimensions, bounded srcset, and eager/high priority for prioritized CDN cards', () => {
    const { container } = render(
      <ProductIndexCard
        modern
        formattedPrice="₦550,000"
        pathPrefix=""
        product={makeProduct({
          image:
            'https://cdn.ogabassey.com/core-assets/products/iphone-16.avif',
        })}
        imagePriority={true}
      />
    );

    const img = screen.getByRole('img');
    expect(img).toHaveAttribute('loading', 'eager');
    expect(img).toHaveAttribute('fetchpriority', 'high');
    expect(img).toHaveAttribute(
      'width',
      String(STOREFRONT_PRODUCT_CARD_IMAGE_DIMENSION)
    );
    expect(img).toHaveAttribute(
      'height',
      String(STOREFRONT_PRODUCT_CARD_IMAGE_DIMENSION)
    );
    expect(PRODUCT_INDEX_CARD_IMAGE_SIZES).toBe(
      '(max-width: 767px) calc(50vw - 24px), (max-width: 1023px) 33vw, (max-width: 1279px) 25vw, 280px'
    );
    expect(img).toHaveAttribute('sizes', PRODUCT_INDEX_CARD_IMAGE_SIZES);

    const avifSource = container.querySelector('source[type="image/avif"]');
    expect(avifSource).not.toBeNull();
    expect(avifSource?.getAttribute('sizes')).toBe(
      PRODUCT_INDEX_CARD_IMAGE_SIZES
    );
    expect(avifSource?.getAttribute('srcset')).toContain('format=avif');
    expect(avifSource?.getAttribute('srcset')).toContain('384w');
    expect(avifSource?.getAttribute('srcset')).not.toContain('828w');
    expect(avifSource?.getAttribute('width')).toBe(
      String(STOREFRONT_PRODUCT_CARD_IMAGE_DIMENSION)
    );
    expect(avifSource?.getAttribute('height')).toBe(
      String(STOREFRONT_PRODUCT_CARD_IMAGE_DIMENSION)
    );
  });

  it('supports eager loading without elevating fetchPriority for non-LCP above-the-fold cards', () => {
    render(
      <ProductIndexCard
        formattedPrice="₦550,000"
        pathPrefix=""
        product={makeProduct()}
        imageLoading="eager"
      />
    );
    const img = screen.getByRole('img');
    expect(img).toHaveAttribute('loading', 'eager');
    expect(img).toHaveAttribute('fetchpriority', 'auto');
  });

  it('keeps ordinary cards lazy rather than competing with first-screen images', () => {
    render(
      <ProductIndexCard
        formattedPrice="₦550,000"
        pathPrefix=""
        product={makeProduct()}
      />
    );
    const img = screen.getByRole('img');
    expect(img).toHaveAttribute('loading', 'lazy');
    expect(img).toHaveAttribute('fetchpriority', 'auto');
    expect(img).toHaveAttribute(
      'width',
      String(STOREFRONT_PRODUCT_CARD_IMAGE_DIMENSION)
    );
    expect(img).toHaveAttribute(
      'height',
      String(STOREFRONT_PRODUCT_CARD_IMAGE_DIMENSION)
    );
  });
});
