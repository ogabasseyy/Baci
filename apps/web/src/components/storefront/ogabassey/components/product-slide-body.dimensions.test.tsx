// @vitest-environment jsdom

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// Restore real next/image getImageProps so CdnFormatImage computes real
// <source> + <img> width, height, src, and srcSet attributes.
vi.mock('next/image', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/image')>();
  return { ...actual };
});

import type { LaunchProductSlide } from './LaunchCarousel';
import { ProductSlideBody } from './product-slide-body';

const SLIDE: LaunchProductSlide = {
  kind: 'product',
  id: 'itel-a06',
  name: 'Itel A06 32GB + 2GB',
  priceLabel: '₦76,372',
  href: '/ogabassey/smartphones/itel-a06-32gb-2gb',
  imageUrl: 'https://cdn.ogabassey.com/core-assets/products/itel/itel-a06.jpg',
  imageAlt: 'Itel A06 32GB + 2GB',
  ctaLabel: 'Shop now',
};

describe('ProductSlideBody dimensions and srcSet cap', () => {
  it('emits integer 560x256 dimensions, high-DPR srcSet up to 1920w, and matching AVIF preload with no /cdn-image/ mismatch', () => {
    const markup = renderToStaticMarkup(
      <ProductSlideBody priority slide={SLIDE} />
    );

    const doc = new DOMParser().parseFromString(markup, 'text/html');
    const source = doc.querySelector('picture source[type="image/avif"]');
    const img = doc.querySelector('picture img');
    const preloadLink = doc.querySelector('link[rel="preload"]');

    expect(markup).not.toContain('/cdn-image/');
    expect(source).not.toBeNull();
    expect(preloadLink).not.toBeNull();
    expect(preloadLink?.getAttribute('as')).toBe('image');
    expect(preloadLink?.getAttribute('type')).toBe('image/avif');
    expect(preloadLink?.getAttribute('fetchpriority')).toBe('high');
    expect(preloadLink?.getAttribute('imagesizes')).toBe(
      source?.getAttribute('sizes')
    );
    expect(preloadLink?.getAttribute('imagesrcset')).toBe(
      source?.getAttribute('srcset')
    );
    expect(source?.getAttribute('width')).toBe('560');
    expect(source?.getAttribute('height')).toBe('256');
    expect(source?.getAttribute('sizes')).toMatch(/^\(max-width: 480px\) 32vw/);
    expect(source?.getAttribute('srcset')).toContain('384w');
    expect(source?.getAttribute('srcset')).toContain('640w');
    expect(source?.getAttribute('srcset')).toContain('1200w');
    expect(source?.getAttribute('srcset')).toContain('1920w');
    for (const oversized of ['2048w', '3840w']) {
      expect(source?.getAttribute('srcset')).not.toContain(oversized);
      expect(img?.getAttribute('srcset')).not.toContain(oversized);
    }

    expect(img).not.toBeNull();
    expect(img?.getAttribute('width')).toBe('560');
    expect(img?.getAttribute('height')).toBe('256');
    expect(img?.getAttribute('loading')).toBe('eager');
    expect(img?.getAttribute('fetchpriority')).toBe('high');
    expect(img?.getAttribute('src')).toContain('width=1920');
    expect(img?.getAttribute('src')).not.toContain('width=3840');
    expect(img?.getAttribute('style') ?? '').not.toContain('position:absolute');
  });
});
