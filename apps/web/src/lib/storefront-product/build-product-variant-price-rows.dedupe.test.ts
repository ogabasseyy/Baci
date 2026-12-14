import { describe, expect, it } from 'vitest';
import type { Product } from '@/lib/products';
import { buildProductVariantPriceRows } from './build-product-variant-price-rows';

describe('buildProductVariantPriceRows variant/offer deduplication', () => {
  it('does not double-list an option covered by both a variant row and a matching condition offer', () => {
    const product: Product = {
      id: 'p1',
      name: 'iPhone 13',
      slug: 'iphone-13',
      description: 'Phone',
      status: 'active',
      price: 400000,
      manage_stock: true,
      stock: 5,
      image: '',
      imageLarge: '',
      imageHint: '',
      brand: 'Apple',
      gtin: '',
      mpn: '',
      has_variants: true,
      has_condition_offers: true,
      variants: [
        {
          id: 'v-128-used',
          product_id: 'p1',
          merchant_id: 'm1',
          condition: 'used',
          price_override: 400000,
          stock_quantity: 2,
          attributes: { storage: '128GB' },
        },
        {
          id: 'v-256-new',
          product_id: 'p1',
          merchant_id: 'm1',
          condition: 'new',
          price_override: 520000,
          stock_quantity: 2,
          attributes: { storage: '256GB' },
        },
      ],
      offers: [
        {
          id: 'offer-used-dup',
          condition: 'used',
          price: 400000,
          stock_quantity: 2,
        },
      ],
    };

    expect(buildProductVariantPriceRows(product, 'NGN')).toEqual([
      {
        label: '128GB',
        condition: 'Used',
        priceText: '₦400,000',
        inStock: true,
      },
      {
        label: '256GB',
        condition: 'Brand New',
        priceText: '₦520,000',
        inStock: true,
      },
    ]);
  });
});
