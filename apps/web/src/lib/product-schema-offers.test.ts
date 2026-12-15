import type { MerchantReturnPolicy } from 'schema-dts';
import { describe, expect, it } from 'vitest';
import {
  buildBaseProductSchemaOffers,
  getSchemaItemCondition,
} from './product-schema-offers';
import { makeSeoProduct } from './seo-utils-product-schema-test-helper';

const sampleSeller = {
  '@type': 'Organization' as const,
  '@id': 'https://ogabassey.com/#online-store',
  name: 'Ogabassey',
};

const sampleReturnPolicy: MerchantReturnPolicy = {
  '@type': 'MerchantReturnPolicy',
  applicableCountry: 'NG',
  returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
  merchantReturnDays: 14,
};

describe('product-schema-offers', () => {
  it('normalizes Schema.org itemCondition URIs with NewCondition fallback', () => {
    expect(getSchemaItemCondition(undefined)).toBe(
      'https://schema.org/NewCondition'
    );
    expect(getSchemaItemCondition('   ')).toBe(
      'https://schema.org/NewCondition'
    );
    expect(getSchemaItemCondition('used')).toBe(
      'https://schema.org/UsedCondition'
    );
  });

  it('omits base Product.offers when product.variants are present', () => {
    const product = makeSeoProduct({
      has_variants: true,
      variants: [
        {
          id: 'v-1',
          product_id: 'prod-1',
          merchant_id: 'merch-1',
          attributes: { storage: '128GB' },
          stock_quantity: 2,
        },
      ],
    });

    expect(
      buildBaseProductSchemaOffers({
        product,
        currency: 'NGN',
        seller: sampleSeller,
      })
    ).toEqual({
      offers: undefined,
      hasMultipleConditionOffers: false,
    });
  });

  it('builds a single base Offer including priceSpecification when compare_at_price exceeds price', () => {
    const product = makeSeoProduct({
      price: 450_000,
      compare_at_price: 520_000,
      stock: 5,
      manage_stock: true,
      taxable: true,
    });

    const result = buildBaseProductSchemaOffers({
      product,
      currency: 'NGN',
      structuredDataProductUrl: new URL(
        'https://ogabassey.com/smartphones/iphone-13'
      ),
      seller: sampleSeller,
      acceptedPaymentMethod: ['Bank transfer'],
      hasMerchantReturnPolicy: sampleReturnPolicy,
    });

    expect(result.hasMultipleConditionOffers).toBe(false);
    expect(Array.isArray(result.offers)).toBe(false);
    expect(result.offers).toMatchObject({
      '@type': 'Offer',
      price: 450_000,
      priceCurrency: 'NGN',
      url: 'https://ogabassey.com/smartphones/iphone-13',
      seller: sampleSeller,
      acceptedPaymentMethod: ['Bank transfer'],
      priceSpecification: {
        '@type': 'PriceSpecification',
        price: 450_000,
        priceCurrency: 'NGN',
        valueAddedTaxIncluded: true,
      },
    });
  });

  it('deduplicates seller and return policy via @id across multiple condition offers', () => {
    const product = makeSeoProduct({
      slug: 'iphone-13-128gb',
      has_condition_offers: true,
      offers: [
        { id: 'off-1', condition: 'new', price: 620_000, stock_quantity: 2 },
        { id: 'off-2', condition: 'used', price: 420_000, stock_quantity: 4 },
      ],
    });

    const result = buildBaseProductSchemaOffers({
      product,
      currency: 'NGN',
      structuredDataProductUrl: new URL(
        'https://ogabassey.com/smartphones/iphone-13-128gb'
      ),
      seller: sampleSeller,
      acceptedPaymentMethod: ['Debit and credit card'],
      hasMerchantReturnPolicy: sampleReturnPolicy,
    });

    expect(result.hasMultipleConditionOffers).toBe(true);
    expect(Array.isArray(result.offers)).toBe(true);
    const offers = result.offers as Record<string, unknown>[];
    expect(offers).toHaveLength(2);
    expect(offers[0]?.seller).toMatchObject({
      '@type': 'Organization',
      '@id': 'https://ogabassey.com/#online-store',
      acceptedPaymentMethod: ['Debit and credit card'],
    });
    expect(offers[1]?.seller).toEqual({
      '@id': 'https://ogabassey.com/#online-store',
    });
    expect(offers[1]?.hasMerchantReturnPolicy).toEqual({
      '@id': 'https://ogabassey.com/smartphones/iphone-13-128gb#return-policy',
    });
  });
});
