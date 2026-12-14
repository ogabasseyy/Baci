import { describe, expect, it } from 'vitest';
import type { Product } from '@/lib/products';
import { buildProductVariantPriceRows } from './build-product-variant-price-rows';

const baseProduct: Product = {
  id: 'iphone-13',
  name: 'iPhone 13',
  slug: 'iphone-13',
  description: 'A15 Bionic smartphone',
  status: 'active',
  price: 400_000,
  manage_stock: true,
  stock: 10,
  image: '',
  imageLarge: '',
  imageHint: '',
  brand: 'Apple',
  gtin: '',
  mpn: '',
  category: 'Smartphones',
  category_slug: 'smartphones',
  has_variants: true,
};

describe('buildProductVariantPriceRows', () => {
  it('collapses same-priced color variants under one clean storage+condition row', () => {
    const rows = buildProductVariantPriceRows(
      {
        ...baseProduct,
        variants: [
          {
            id: 'v-midnight',
            product_id: 'iphone-13',
            merchant_id: 'm1',
            condition: 'used',
            price_override: 390_000,
            stock_quantity: 2,
            attributes: { storage: '128GB', color: 'Midnight' },
          },
          {
            id: 'v-starlight',
            product_id: 'iphone-13',
            merchant_id: 'm1',
            condition: 'used',
            price_override: 390_000,
            stock_quantity: 2,
            attributes: { storage: '128GB', color: 'Starlight' },
          },
        ],
      },
      'NGN'
    );

    expect(rows).toEqual([
      {
        label: '128GB',
        condition: 'Used',
        priceText: '₦390,000',
        inStock: true,
      },
    ]);
  });

  it('disambiguates same-storage/same-condition variants with different prices by their distinguishing attributes', () => {
    const rows = buildProductVariantPriceRows(
      {
        ...baseProduct,
        variants: [
          {
            id: 'v-midnight',
            product_id: 'iphone-13',
            merchant_id: 'm1',
            condition: 'used',
            price_override: 390_000,
            stock_quantity: 2,
            attributes: { storage: '128GB', color: 'Midnight' },
          },
          {
            id: 'v-green',
            product_id: 'iphone-13',
            merchant_id: 'm1',
            condition: 'used',
            price_override: 420_000,
            stock_quantity: 1,
            attributes: { storage: '128GB', color: 'Alpine Green' },
          },
        ],
      },
      'NGN'
    );

    expect(rows).toEqual([
      {
        label: '128GB / Midnight',
        condition: 'Used',
        priceText: '₦390,000',
        inStock: true,
      },
      {
        label: '128GB / Alpine Green',
        condition: 'Used',
        priceText: '₦420,000',
        inStock: true,
      },
    ]);
  });

  it('emits an explicit price range when identical-attribute configurations carry different prices', () => {
    const rows = buildProductVariantPriceRows(
      {
        ...baseProduct,
        variants: [
          {
            id: 'v-1',
            product_id: 'iphone-13',
            merchant_id: 'm1',
            condition: 'used',
            price_override: 390_000,
            stock_quantity: 2,
            attributes: { storage: '128GB' },
          },
          {
            id: 'v-2',
            product_id: 'iphone-13',
            merchant_id: 'm1',
            condition: 'used',
            price_override: 415_000,
            stock_quantity: 2,
            attributes: { storage: '128GB' },
          },
        ],
      },
      'NGN'
    );

    expect(rows).toEqual([
      {
        label: '128GB',
        condition: 'Used',
        priceText: '₦390,000 – ₦415,000',
        inStock: true,
      },
    ]);
  });

  it('excludes condition offers with null stock_quantity when managed parent stock is depleted', () => {
    const rows = buildProductVariantPriceRows(
      {
        ...baseProduct,
        has_variants: false,
        manage_stock: true,
        stock: 0,
        stock_quantity: 0,
        offers: [
          {
            id: 'offer-used',
            condition: 'used',
            price: 350_000,
            stock_quantity: null as unknown as number,
          },
          {
            id: 'offer-open',
            condition: 'open_box',
            price: 410_000,
            stock_quantity: null as unknown as number,
          },
        ],
      },
      'NGN'
    );

    expect(rows).toEqual([]);
  });
});
