import { describe, expect, it } from 'vitest';
import type { Product } from '../types';
import {
  cleanUsableImage,
  hasCategoryRecentCarouselImage,
  usableImageUrl,
} from './category-recent-carousel-images';

function createProduct(overrides: Partial<Product> = {}): Product {
  return {
    id: 'prod-1',
    image: '',
    name: 'Test Phone',
    price: '₦100,000',
    ...overrides,
  };
}

describe('cleanUsableImage', () => {
  it('returns trimmed real image URLs', () => {
    expect(cleanUsableImage('  https://cdn.ogabassey.com/phone.webp  ')).toBe(
      'https://cdn.ogabassey.com/phone.webp'
    );
    expect(cleanUsableImage('/images/iphone.jpg')).toBe('/images/iphone.jpg');
  });

  it('returns undefined for empty, nullish, local placeholder, and external placeholder URLs', () => {
    expect(cleanUsableImage(undefined)).toBeUndefined();
    expect(cleanUsableImage(null)).toBeUndefined();
    expect(cleanUsableImage('')).toBeUndefined();
    expect(cleanUsableImage('   ')).toBeUndefined();
    expect(cleanUsableImage('/placeholder.svg')).toBeUndefined();
    expect(
      cleanUsableImage('/assets/placeholder.png?v=1#hash')
    ).toBeUndefined();
    expect(
      cleanUsableImage('https://cdn.example.com/placeholder.SVG?w=400')
    ).toBeUndefined();
    expect(cleanUsableImage('https://placehold.co/600x400')).toBeUndefined();
    expect(cleanUsableImage('https://via.placeholder.com/300')).toBeUndefined();
  });
});

describe('usableImageUrl', () => {
  it('prefers a usable primary image', () => {
    const product = createProduct({
      image: 'https://cdn.ogabassey.com/primary.webp',
      images: ['https://cdn.ogabassey.com/gallery.webp'],
    });
    expect(usableImageUrl(product)).toBe(
      'https://cdn.ogabassey.com/primary.webp'
    );
  });

  it('falls back through the gallery when primary image is blank or placeholder', () => {
    const product = createProduct({
      image: '/placeholder.svg',
      images: [
        'https://placehold.co/400',
        'https://cdn.ogabassey.com/real.webp',
      ],
    });
    expect(usableImageUrl(product)).toBe('https://cdn.ogabassey.com/real.webp');
  });

  it('returns undefined when neither primary nor gallery has a usable image', () => {
    const product = createProduct({
      image: '   ',
      images: ['/placeholder.png', 'https://via.placeholder.com/150'],
    });
    expect(usableImageUrl(product)).toBeUndefined();
  });
});

describe('hasCategoryRecentCarouselImage', () => {
  it('returns true when categoryImage is usable even with no products', () => {
    expect(
      hasCategoryRecentCarouselImage([], 'https://cdn.ogabassey.com/cat.webp')
    ).toBe(true);
  });

  it('returns true when categoryImage is placeholder but a product has a usable image', () => {
    expect(
      hasCategoryRecentCarouselImage(
        [
          createProduct({ image: '/placeholder.svg' }),
          createProduct({ image: 'https://cdn.ogabassey.com/item.webp' }),
        ],
        '/placeholder.svg'
      )
    ).toBe(true);
  });

  it('returns false when categoryImage and all products lack usable images', () => {
    expect(
      hasCategoryRecentCarouselImage(
        [createProduct({ image: '/placeholder.png', images: [] })],
        null
      )
    ).toBe(false);
  });
});
