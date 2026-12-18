import { render, screen } from '@testing-library/react';
import type React from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { Product } from '../types';

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...rest
  }: { children: React.ReactNode; href: string } & Record<string, unknown>) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock('next/image', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/image')>();
  return { ...actual };
});

import { HomeProductGridCard } from './HomeProductGridCard';

const cdnProduct: Product = {
  id: 'product-1',
  name: 'iPhone 17 Pro Max',
  price: '₦2,100,000',
  image: 'https://cdn.ogabassey.com/core-assets/products/iphone-17.avif',
  category: 'Smartphones',
  slug: 'iphone-17-pro-max',
  categories: {
    id: 'cat-smartphones',
    name: 'Smartphones',
    slug: 'smartphones',
  },
  condition: 'New',
};

describe('HomeProductGridCard capped dimensions', () => {
  it('renders 640x640 image and source attributes with [128..640] srcSet bounds', () => {
    const { container } = render(
      <HomeProductGridCard
        product={cdnProduct}
        deferImageLoading={false}
        disableAvifTier={false}
      />
    );

    const img = screen.getByRole('img', { name: cdnProduct.name });
    const avifSource = container.querySelector(
      'picture source[type="image/avif"]'
    );

    expect(img).toHaveAttribute('width', '640');
    expect(img).toHaveAttribute('height', '640');
    expect(img).toHaveClass('ogabassey-home-product-card__image');
    expect(avifSource).not.toBeNull();
    expect(avifSource).toHaveAttribute('width', '640');
    expect(avifSource).toHaveAttribute('height', '640');

    const imgSrcSet = img.getAttribute('srcset') ?? '';
    const avifSrcSet = avifSource?.getAttribute('srcset') ?? '';
    expect(imgSrcSet).toContain('128w');
    expect(imgSrcSet).toContain('640w');
    expect(imgSrcSet).not.toContain('750w');
    expect(imgSrcSet).not.toContain('1920w');
    expect(avifSrcSet).toContain('128w');
    expect(avifSrcSet).toContain('640w');
    expect(avifSrcSet).not.toContain('750w');
  });
});
