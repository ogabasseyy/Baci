import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Product } from '@/lib/products';
import { redirectInvalidCategoryProductVariantParams } from './category-product-variant-redirect';

const mockPermanentRedirect = vi.fn((url: string) => {
  throw new Error(`NEXT_REDIRECT:${url}`);
});

vi.mock('next/navigation', () => ({
  permanentRedirect: (url: string) => mockPermanentRedirect(url),
}));

const productWithVariants: Product = {
  id: 'prod-1',
  name: 'iPhone 15 Pro',
  slug: 'iphone-15-pro',
  description: 'Flagship phone',
  status: 'active',
  price: 1500000,
  manage_stock: true,
  stock: 5,
  image: 'https://cdn.example.com/iphone.jpg',
  imageLarge: 'https://cdn.example.com/iphone-large.jpg',
  imageHint: '',
  brand: 'Apple',
  gtin: '',
  mpn: '',
  category: 'Smartphones',
  category_slug: 'smartphones',
  variants: [
    {
      id: 'var-256-black',
      merchant_id: 'merchant-1',
      product_id: 'prod-1',
      condition: 'new',
      price_override: 1500000,
      stock_quantity: 5,
      attributes: { storage: '256GB', color: 'Black' },
    },
  ],
};

describe('redirectInvalidCategoryProductVariantParams', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('redirects attribute-only variant parameters to the canonical path', () => {
    expect(() =>
      redirectInvalidCategoryProductVariantParams(
        'ogabassey',
        productWithVariants,
        { storage: '256GB', color: 'Black' }
      )
    ).toThrow('NEXT_REDIRECT:/ogabassey/smartphones/iphone-15-pro');
  });

  it('redirects zero-match variant query parameters for custom domains', () => {
    expect(() =>
      redirectInvalidCategoryProductVariantParams(
        'ogabassey.com',
        productWithVariants,
        { condition: 'new', storage: '1TB' }
      )
    ).toThrow('NEXT_REDIRECT:/smartphones/iphone-15-pro');
  });

  it('does not redirect valid variant_id deep links or empty queries', () => {
    expect(() =>
      redirectInvalidCategoryProductVariantParams(
        'ogabassey',
        productWithVariants,
        { variant_id: 'var-256-black' }
      )
    ).not.toThrow();
    expect(() =>
      redirectInvalidCategoryProductVariantParams(
        'ogabassey',
        productWithVariants,
        {}
      )
    ).not.toThrow();
    expect(mockPermanentRedirect).not.toHaveBeenCalled();
  });

  it('does not redirect unknown variant_id deep links handled inline as missing', () => {
    expect(() =>
      redirectInvalidCategoryProductVariantParams(
        'ogabassey',
        productWithVariants,
        { variant_id: 'missing-variant' }
      )
    ).not.toThrow();
    expect(mockPermanentRedirect).not.toHaveBeenCalled();
  });
});
