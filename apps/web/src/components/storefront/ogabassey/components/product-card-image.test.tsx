import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PLACEHOLDER_IMAGE } from '@/lib/image-utils';
import type { Product } from '../types';
import { ProductCardImage } from './product-card-image';

vi.mock('@/components/storefront/cdn-format-image', () => ({
  CdnFormatImage: (props: Record<string, unknown>) => {
    const {
      alt,
      fill: _fill,
      maxSrcSetWidth,
      preload,
      ...imageProps
    } = props;
    // biome-ignore lint/performance/noImgElement: test mock
    return (
      <img
        {...imageProps}
        alt={String(alt ?? '')}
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

const baseProduct: Product = {
  category: 'smartphones',
  condition: 'New',
  description: 'A test smartphone',
  id: 'p-1',
  image: 'https://cdn.ogabassey.com/products/iphone-18-pro.avif',
  name: 'iPhone 18 Pro',
  price: '₦2,078,000',
  rating: 4.8,
  slug: 'iphone-18-pro',
};

describe('ProductCardImage', () => {
  it('renders eager loading and high fetch priority when imagePriority is true', () => {
    render(
      <ProductCardImage
        className="object-cover"
        imagePriority={true}
        product={baseProduct}
        sizes="(max-width: 768px) 50vw, 25vw"
      />
    );
    const img = screen.getByRole('img');
    expect(img).toHaveAttribute('loading', 'eager');
    expect(img).toHaveAttribute('fetchpriority', 'high');
    expect(img).toHaveAttribute('data-preload', 'false');
    expect(img).toHaveAttribute(
      'src',
      'https://cdn.ogabassey.com/products/iphone-18-pro.avif'
    );
  });

  it('forwards preloadImage to CdnFormatImage only when explicitly requested', () => {
    render(
      <ProductCardImage
        className="object-cover"
        imagePriority={true}
        preloadImage={true}
        product={baseProduct}
        sizes="(max-width: 768px) 50vw, 25vw"
      />
    );
    expect(screen.getByRole('img')).toHaveAttribute('data-preload', 'true');
  });

  it('defaults to lazy loading and auto fetch priority when imagePriority is omitted', () => {
    render(
      <ProductCardImage
        className="object-cover"
        product={baseProduct}
        sizes="(max-width: 768px) 50vw, 25vw"
      />
    );
    const img = screen.getByRole('img');
    expect(img).toHaveAttribute('loading', 'lazy');
    expect(img).toHaveAttribute('fetchpriority', 'auto');
    expect(img).toHaveAttribute('width', '280');
    expect(img).toHaveAttribute('height', '280');
    expect(img).toHaveAttribute('data-max-srcset-width', '750');
    expect(img).toHaveClass('h-full', 'w-full', 'object-cover');
  });

  it('normalizes exact h-full and w-full tokens instead of matching substrings like max-h-full', () => {
    const { rerender } = render(
      <ProductCardImage
        className="max-h-full object-contain"
        product={baseProduct}
        sizes="(max-width: 768px) 50vw, 25vw"
      />
    );

    const img = screen.getByRole('img');
    expect(img).toHaveClass('h-full', 'w-full', 'max-h-full', 'object-contain');

    rerender(
      <ProductCardImage
        className="h-full object-cover"
        product={baseProduct}
        sizes="(max-width: 768px) 50vw, 25vw"
      />
    );

    expect(img).toHaveClass('h-full', 'w-full', 'object-cover');
    expect(img.className.split(/\s+/).filter((t) => t === 'h-full')).toHaveLength(1);
  });

  it('falls back to PLACEHOLDER_IMAGE with empty alt when product image is blank', () => {
    const { container } = render(
      <ProductCardImage
        className="object-cover"
        product={{ ...baseProduct, image: '   ' }}
        sizes="100vw"
      />
    );
    const img = container.querySelector('img');
    expect(img).toHaveAttribute('src', PLACEHOLDER_IMAGE);
    expect(img).toHaveAttribute('alt', '');
  });
});
