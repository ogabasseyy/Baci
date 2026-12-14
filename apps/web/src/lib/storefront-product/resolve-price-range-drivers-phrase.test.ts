import { describe, expect, it } from 'vitest';
import type { Product } from '@/lib/products';
import { buildProductVariantPriceRows } from './build-product-variant-price-rows';
import { resolvePriceRangeDriversPhrase } from './resolve-price-range-drivers-phrase';

const baseProduct: Product = {
  id: 'p1',
  name: 'iPhone 16',
  slug: 'iphone-16',
  description: 'Phone',
  status: 'active',
  price: 1200000,
  manage_stock: true,
  stock: 5,
  image: '',
  imageLarge: '',
  imageHint: '',
  brand: 'Apple',
  gtin: '',
  mpn: '',
  has_variants: true,
};

describe('resolvePriceRangeDriversPhrase', () => {
  it('excludes confounded secondary axes (colour nested inside storage) when storage alone determines price', () => {
    const product: Product = {
      ...baseProduct,
      variants: [
        {
          id: 'v1',
          product_id: 'p1',
          merchant_id: 'm1',
          condition: 'new',
          price_override: 1200000,
          stock_quantity: 2,
          attributes: { storage: '128GB', color: 'Midnight' },
        },
        {
          id: 'v2',
          product_id: 'p1',
          merchant_id: 'm1',
          condition: 'new',
          price_override: 1350000,
          stock_quantity: 2,
          attributes: { storage: '256GB', color: 'Alpine Green' },
        },
      ],
    };
    const rows = buildProductVariantPriceRows(product, 'NGN');
    expect(resolvePriceRangeDriversPhrase(product, rows, 'NGN')).toBe(
      'storage'
    );
  });

  it('includes both storage and color when each axis independently changes price holding the other constant', () => {
    const product: Product = {
      ...baseProduct,
      variants: [
        {
          id: 'v1',
          product_id: 'p1',
          merchant_id: 'm1',
          condition: 'new',
          price_override: 1200000,
          stock_quantity: 2,
          attributes: { storage: '128GB', color: 'Midnight' },
        },
        {
          id: 'v2',
          product_id: 'p1',
          merchant_id: 'm1',
          condition: 'new',
          price_override: 1240000,
          stock_quantity: 2,
          attributes: { storage: '128GB', color: 'Desert Titanium' },
        },
        {
          id: 'v3',
          product_id: 'p1',
          merchant_id: 'm1',
          condition: 'new',
          price_override: 1380000,
          stock_quantity: 2,
          attributes: { storage: '256GB', color: 'Midnight' },
        },
      ],
    };
    const rows = buildProductVariantPriceRows(product, 'NGN');
    expect(resolvePriceRangeDriversPhrase(product, rows, 'NGN')).toBe(
      'storage and color'
    );
  });
});
