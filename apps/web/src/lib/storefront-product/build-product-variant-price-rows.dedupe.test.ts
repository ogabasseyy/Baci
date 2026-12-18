import { describe, expect, it } from 'vitest';
import type { Product } from '@/lib/products';
import { buildProductPdpFaqContent } from './build-product-pdp-faqs';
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

  it('excludes stock-less variants and avoids in-stock FAQ claims when a stock-managed parent is out of stock', () => {
    const outOfStockManagedParent: Product = {
      id: 'prod-oos-parent',
      name: 'Galaxy S24',
      description: 'Phone',
      status: 'active',
      price: 1_100_000,
      manage_stock: true,
      stock: 0,
      stock_quantity: 0,
      image: 'https://cdn.example.com/s24.jpg',
      imageLarge: 'https://cdn.example.com/s24.jpg',
      imageHint: 'phone',
      brand: 'Samsung',
      gtin: '',
      mpn: '',
      has_variants: true,
      variants: [
        {
          id: 'v-undef-stock',
          product_id: 'prod-oos-parent',
          merchant_id: 'm-1',
          attributes: { storage: '256GB' },
          price_override: 1_100_000,
          stock_quantity: undefined as unknown as number,
        },
      ],
    };

    expect(
      buildProductVariantPriceRows(outOfStockManagedParent, 'NGN')
    ).toEqual([]);
    const faqContent = buildProductPdpFaqContent({
      product: outOfStockManagedParent,
      merchantDisplayName: 'Ogabassey',
      categoryName: 'Smartphones',
      currency: 'NGN',
      country: 'NG',
      trustProfile: { socialLinks: {}, derivedLinks: {} },
    });
    expect(faqContent.priceRows).toEqual([]);
    for (const faq of faqContent.faqs) {
      expect(faq.answer).not.toContain('Available in-stock options include');
    }
  });
});
