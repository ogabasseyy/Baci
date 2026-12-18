import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { HomeProductGridFallbackImage } from './home-product-grid-fallback-image';

vi.mock('next/image', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/image')>();
  return { ...actual };
});

describe('HomeProductGridFallbackImage', () => {
  it('renders a lazy image with explicit 640x640 dimensions, class, and alt', () => {
    render(
      <HomeProductGridFallbackImage
        alt="iPhone 17 Pro Max"
        src="https://example.com/iphone.jpg"
      />
    );

    const img = screen.getByAltText('iPhone 17 Pro Max');
    expect(img).toHaveAttribute('loading', 'lazy');
    expect(img).toHaveAttribute('decoding', 'async');
    expect(img).toHaveAttribute('width', '640');
    expect(img).toHaveAttribute('height', '640');
    expect(img).toHaveClass('ogabassey-home-product-card__image');
    expect(img.getAttribute('style') ?? '').not.toContain('position: absolute');
  });

  it('renders a plain image capped to [128..640] srcSet widths with no AVIF tier', () => {
    // The SSR fallback is the entire product image for no-JS readers and
    // pre-hydration browsers: an AVIF <source> could fail before any
    // recovery attaches, so the fallback emits the JPEG <img> only.
    const { container } = render(
      <HomeProductGridFallbackImage
        alt="Phone"
        src="https://cdn.ogabassey.com/core-assets/products/phone.avif"
      />
    );

    expect(container.querySelector('picture')).toBeNull();
    expect(
      container.querySelector('source[type="image/avif"]')
    ).toBeNull();
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    expect(img).toHaveAttribute('width', '640');
    expect(img).toHaveAttribute('height', '640');
    expect(img?.getAttribute('src')).toContain('format=jpeg');
    expect(img?.getAttribute('src')).toContain('width=640');

    const srcSet = img?.getAttribute('srcset') ?? '';
    expect(srcSet).toContain('128w');
    expect(srcSet).toContain('640w');
    expect(srcSet).not.toContain('96w');
    expect(srcSet).not.toContain('750w');
    expect(srcSet).not.toContain('1920w');
  });
});
