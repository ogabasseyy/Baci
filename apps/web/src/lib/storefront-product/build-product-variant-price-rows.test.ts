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

  it('preserves all distinct purchasable configurations above 12 rows without silent truncation', () => {
    const variants = Array.from({ length: 15 }, (_, index) => ({
      id: `v-${index + 1}`,
      product_id: 'iphone-13',
      merchant_id: 'm1',
      condition: index % 2 === 0 ? ('new' as const) : ('used' as const),
      price_override: 300_000 + index * 25_000,
      stock_quantity: 2,
      attributes: { storage: `${64 + index * 64}GB` },
    }));

    const rows = buildProductVariantPriceRows(
      { ...baseProduct, variants },
      'NGN'
    );

    expect(rows).toHaveLength(15);
    expect(rows[14]).toMatchObject({
      label: '960GB',
      priceText: '₦650,000',
    });
  });

  it('deduplicates identical configuration, condition, and price rows across variant and condition-offer sources', () => {
    const rows = buildProductVariantPriceRows(
      {
        ...baseProduct,
        variants: [
          {
            id: 'v-used',
            product_id: 'iphone-13',
            merchant_id: 'm1',
            condition: 'used',
            price_override: 350_000,
            stock_quantity: 2,
            attributes: {},
          },
          {
            id: 'v-new',
            product_id: 'iphone-13',
            merchant_id: 'm1',
            condition: 'new',
            price_override: 450_000,
            stock_quantity: 2,
            attributes: { storage: '128GB' },
          },
        ],
        offers: [
          {
            id: 'offer-used',
            condition: 'used',
            price: 350_000,
            stock_quantity: 2,
          },
        ],
      },
      'NGN'
    );

    expect(rows).toEqual([
      {
        label: 'Used',
        condition: 'Used',
        priceText: '₦350,000',
        inStock: true,
      },
      {
        label: '128GB',
        condition: 'Brand New',
        priceText: '₦450,000',
        inStock: true,
      },
    ]);
  });

  it('marks untracked zero-quantity variants on unmanaged-stock products as inStock: false while preserving sellable configurations', () => {
    const rows = buildProductVariantPriceRows(
      {
        ...baseProduct,
        manage_stock: false,
        stock: 0,
        stock_quantity: 0,
        variants: [
          {
            id: 'v-128-untracked',
            product_id: 'iphone-13',
            merchant_id: 'm1',
            condition: 'used',
            price_override: 390_000,
            stock_quantity: 0,
            attributes: { storage: '128GB' },
          },
          {
            id: 'v-256-tracked-in',
            product_id: 'iphone-13',
            merchant_id: 'm1',
            condition: 'used',
            price_override: 430_000,
            stock_quantity: 2,
            inventory_tracking_policy: 'standard',
            attributes: { storage: '256GB' },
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
        inStock: false,
      },
      {
        label: '256GB',
        condition: 'Used',
        priceText: '₦430,000',
        inStock: true,
      },
    ]);
  });
});
