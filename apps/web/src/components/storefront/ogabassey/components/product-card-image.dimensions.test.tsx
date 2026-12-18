// @vitest-environment jsdom

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// Restore real next/image getImageProps so CdnFormatImage computes real
// <source> + <img> width, height, src, and srcSet attributes.
vi.mock('next/image', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/image')>();
  return { ...actual };
});

import type { Product } from '../types';
import { ProductCardImage } from './product-card-image';
import { STOREFRONT_PRODUCT_CARD_IMAGE_SIZES } from './product-grid-image-sizes';

const CDN_IMAGE = 'https://cdn.ogabassey.com/core-assets/products/itel/a06.jpg';
const SUPABASE_IMAGE =
  'https://aivqthbxdshhltbwipbr.supabase.co/storage/v1/object/public/images/ogabassey/itel/itel-it5033.webp';

const baseProduct: Product = {
  category: 'smartphones',
  condition: 'New',
  description: 'Test phone description',
  id: 'p-1',
  image: CDN_IMAGE,
  name: 'Itel A06',
  price: '₦76,000',
  rating: 4.5,
  slug: 'itel-a06',
};

describe('ProductCardImage dimensions and srcSet cap', () => {
  it('emits integer 280x280 dimensions and <=750w srcSet on <source> and lazy <img> for CDN assets', () => {
    const markup = renderToStaticMarkup(
      <ProductCardImage
        className="object-cover"
        product={baseProduct}
        sizes={STOREFRONT_PRODUCT_CARD_IMAGE_SIZES}
      />
    );

    const doc = new DOMParser().parseFromString(markup, 'text/html');
    const source = doc.querySelector('picture source[type="image/avif"]');
    const img = doc.querySelector('picture img');

    expect(source).not.toBeNull();
    expect(source?.getAttribute('width')).toBe('280');
    expect(source?.getAttribute('height')).toBe('280');
    expect(source?.getAttribute('srcset')).toContain('384w');
    expect(source?.getAttribute('srcset')).toContain('750w');
    for (const oversized of ['828w', '1080w', '1200w', '1920w', '3840w']) {
      expect(source?.getAttribute('srcset')).not.toContain(oversized);
      expect(img?.getAttribute('srcset')).not.toContain(oversized);
    }

    expect(img).not.toBeNull();
    expect(img?.getAttribute('width')).toBe('280');
    expect(img?.getAttribute('height')).toBe('280');
    expect(img?.getAttribute('loading')).toBe('lazy');
    expect(img?.getAttribute('src')).toContain('width=750');
    expect(img?.getAttribute('src')).not.toContain('width=3840');
    expect(img?.getAttribute('style') ?? '').not.toContain('position:absolute');
  });

  it('caps Supabase non-CDN product images at <=750w with explicit dimensions even when imagePriority is true', () => {
    const markup = renderToStaticMarkup(
      <ProductCardImage
        className="object-cover"
        imagePriority={true}
        product={{ ...baseProduct, image: SUPABASE_IMAGE }}
        sizes={STOREFRONT_PRODUCT_CARD_IMAGE_SIZES}
      />
    );

    const doc = new DOMParser().parseFromString(markup, 'text/html');
    expect(doc.querySelector('picture')).toBeNull();
    const img = doc.querySelector('img');

    expect(img?.getAttribute('width')).toBe('280');
    expect(img?.getAttribute('height')).toBe('280');
    expect(img?.getAttribute('loading')).toBe('eager');
    expect(img?.getAttribute('fetchpriority')).toBe('high');
    expect(img?.getAttribute('srcset')).toContain('750w');
    for (const oversized of ['828w', '1080w', '1920w', '3840w']) {
      expect(img?.getAttribute('srcset')).not.toContain(oversized);
    }
    expect(img?.getAttribute('src')).not.toContain('w=3840');
  });
});
