import { describe, expect, it } from 'vitest';
import type { Product } from '@/lib/products';
import { buildMerchantTrustProfile } from '@/lib/storefront-trust/build-merchant-trust-profile';
import { buildProductPdpFaqContent } from './build-product-pdp-faqs';

const sampleProduct: Product = {
  id: 'iphone-13',
  name: 'iPhone 13',
  slug: 'iphone-13',
  description: 'A15 Bionic smartphone',
  status: 'active',
  price: 437500,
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
  variants: [
    {
      id: 'v-128-used',
      product_id: 'iphone-13',
      merchant_id: 'm1',
      condition: 'used',
      price_override: 397727.28,
      stock_quantity: 4,
      attributes: { storage: '128GB', color: 'Midnight' },
    },
    {
      id: 'v-256-used',
      product_id: 'iphone-13',
      merchant_id: 'm1',
      condition: 'used',
      price_override: 437500,
      stock_quantity: 3,
      attributes: { storage: '256GB', color: 'Midnight' },
    },
    {
      id: 'v-256-open',
      product_id: 'iphone-13',
      merchant_id: 'm1',
      condition: 'open_box',
      price_override: 500000,
      stock_quantity: 2,
      attributes: { storage: '256GB', color: 'Midnight' },
    },
    {
      id: 'v-oos',
      product_id: 'iphone-13',
      merchant_id: 'm1',
      condition: 'new',
      price_override: 650000,
      stock_quantity: 0,
      attributes: { storage: '512GB' },
    },
  ],
};

describe('buildProductPdpFaqContent', () => {
  it('builds deduplicated sorted in-stock price rows and factual FAQs', () => {
    const trustProfile = buildMerchantTrustProfile(
      { slug: 'ogabassey' },
      'https://ogabassey.com'
    );
    const result = buildProductPdpFaqContent({
      product: sampleProduct,
      merchantDisplayName: 'Ogabassey',
      categoryName: 'Smartphones',
      currency: 'NGN',
      country: 'NG',
      trustProfile,
    });

    expect(result.priceRows).toEqual([
      {
        label: '128GB',
        condition: 'Used',
        priceText: '₦397,727',
        inStock: true,
      },
      {
        label: '256GB',
        condition: 'Used',
        priceText: '₦437,500',
        inStock: true,
      },
      {
        label: '256GB',
        condition: 'Open Box',
        priceText: '₦500,000',
        inStock: true,
      },
    ]);

    expect(result.faqs).toHaveLength(3);
    expect(result.faqs[0]?.question).toBe('How much is iPhone 13 in Nigeria?');
    expect(result.faqs[0]?.answer).toContain('₦397,727');
    expect(result.faqs[0]?.answer).toContain('₦500,000');
    expect(result.faqs[0]?.answer).toContain(
      'depending on storage and condition.'
    );
    expect(result.faqs[1]?.answer).toContain('128GB (Used)');
    expect(result.faqs[2]?.answer).toContain('GIG Logistics');
    expect(result.faqs[2]?.answer).toContain('14-day return window');
  });

  it('omits price table when fewer than 2 purchasable configurations exist', () => {
    const result = buildProductPdpFaqContent({
      product: { ...sampleProduct, has_variants: false, variants: [] },
      merchantDisplayName: 'Ogabassey',
      categoryName: 'Smartphones',
      currency: 'NGN',
      country: 'NG',
    });

    expect(result.priceRows).toEqual([]);
    expect(result.faqs).toHaveLength(1);
    expect(result.faqs[0]?.answer).toContain('₦437,500');
  });

  it('excludes serialized_strict variants with zero available_units even when parent manage_stock is false', () => {
    const result = buildProductPdpFaqContent({
      product: {
        ...sampleProduct,
        manage_stock: false,
        variants: [
          {
            id: 'v-128-unlimited',
            product_id: 'iphone-13',
            merchant_id: 'm1',
            condition: 'used',
            price_override: 400000,
            stock_quantity: 0,
            attributes: { storage: '128GB' },
          },
          {
            id: 'v-256-unlimited',
            product_id: 'iphone-13',
            merchant_id: 'm1',
            condition: 'used',
            price_override: 450000,
            stock_quantity: 0,
            attributes: { storage: '256GB' },
          },
          {
            id: 'v-512-serialized-oos',
            product_id: 'iphone-13',
            merchant_id: 'm1',
            condition: 'new',
            price_override: 350000,
            stock_quantity: 0,
            available_units: 0,
            effective_policy: 'serialized_strict',
            inventory_tracking_policy: 'serialized_strict',
            attributes: { storage: '512GB' },
          },
        ],
      },
      merchantDisplayName: 'Ogabassey',
      categoryName: 'Smartphones',
      currency: 'NGN',
      country: 'NG',
    });

    expect(result.priceRows.map((row) => row.label)).toEqual([
      '128GB',
      '256GB',
    ]);
    expect(result.faqs[1]?.answer).not.toContain('512GB');
  });

  it('preserves distinct unmapped conditions without fabricating UK Used provenance', () => {
    const result = buildProductPdpFaqContent({
      product: {
        ...sampleProduct,
        variants: [
          {
            id: 'v-pre-owned',
            product_id: 'iphone-13',
            merchant_id: 'm1',
            condition: 'pre_owned' as unknown as 'used',
            price_override: 410000,
            stock_quantity: 2,
            attributes: { storage: '256GB' },
          },
          {
            id: 'v-like-new',
            product_id: 'iphone-13',
            merchant_id: 'm1',
            condition: 'like_new' as unknown as 'used',
            price_override: 460000,
            stock_quantity: 2,
            attributes: { storage: '256GB' },
          },
          {
            id: 'v-grade-a',
            product_id: 'iphone-13',
            merchant_id: 'm1',
            condition: 'grade_a' as unknown as 'used',
            price_override: 475000,
            stock_quantity: 2,
            attributes: { storage: '256GB' },
          },
        ],
      },
      merchantDisplayName: 'US Store',
      categoryName: 'Smartphones',
      currency: 'USD',
      country: 'US',
    });

    expect(result.priceRows).toEqual([
      expect.objectContaining({ label: '256GB', condition: 'Pre-Owned' }),
      expect.objectContaining({ label: '256GB', condition: 'Like New' }),
      expect.objectContaining({ label: '256GB', condition: 'Grade A' }),
    ]);
    expect(JSON.stringify(result)).not.toContain('UK Used');
    expect(result.faqs[0]?.answer).toContain('depending on condition.');
  });

  it('attributes colour-driven price spreads to color rather than storage or RAM', () => {
    const result = buildProductPdpFaqContent({
      product: {
        ...sampleProduct,
        variants: [
          {
            id: 'v-black',
            product_id: 'iphone-13',
            merchant_id: 'm1',
            condition: 'new',
            price_override: 450000,
            stock_quantity: 3,
            attributes: { colour: 'Midnight' },
          },
          {
            id: 'v-green',
            product_id: 'iphone-13',
            merchant_id: 'm1',
            condition: 'new',
            price_override: 485000,
            stock_quantity: 2,
            attributes: { colour: 'Alpine Green' },
          },
        ],
      },
      merchantDisplayName: 'Ogabassey',
      categoryName: 'Smartphones',
      currency: 'NGN',
      country: 'NG',
    });

    expect(result.faqs[0]?.answer).toContain('depending on color.');
    expect(result.faqs[0]?.answer).not.toContain('RAM');
    expect(result.faqs[0]?.answer).not.toContain('storage');
  });

  it('attributes both storage and color when price varies across both axes even when color is omitted from spec-grouped row labels', () => {
    const dualDriverResult = buildProductPdpFaqContent({
      product: {
        ...sampleProduct,
        variants: [
          {
            id: 'v-128-black',
            product_id: 'iphone-13',
            merchant_id: 'm1',
            condition: 'new',
            price_override: 450000,
            stock_quantity: 3,
            attributes: { storage: '128GB', color: 'Midnight' },
          },
          {
            id: 'v-256-green',
            product_id: 'iphone-13',
            merchant_id: 'm1',
            condition: 'new',
            price_override: 520000,
            stock_quantity: 2,
            attributes: { storage: '256GB', color: 'Alpine Green' },
          },
        ],
      },
      merchantDisplayName: 'Ogabassey',
      categoryName: 'Smartphones',
      currency: 'NGN',
      country: 'NG',
    });
    expect(dualDriverResult.priceRows.map((row) => row.label)).toEqual([
      '128GB',
      '256GB',
    ]);
    expect(dualDriverResult.faqs[0]?.answer).toContain(
      'depending on storage and color.'
    );
  });
});
