import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CachedMerchant } from '@/lib/cached-data';
import type { Product } from '@/lib/products';
import { buildMerchantTrustProfile } from '@/lib/storefront-trust/build-merchant-trust-profile';
import { buildCategoryProductPageFacts } from './category-product-structured-data';

const mockGetCachedProductSchemaShipping = vi.fn();
const mockGetCachedProductSchemaReviews = vi.fn();

vi.mock('@/lib/storefront-product/get-cached-product-schema-shipping', () => ({
  getCachedProductSchemaShipping: (...args: unknown[]) =>
    mockGetCachedProductSchemaShipping(...args),
}));

vi.mock('@/lib/storefront-product/get-cached-product-schema-reviews', () => ({
  getCachedProductSchemaReviews: (...args: unknown[]) =>
    mockGetCachedProductSchemaReviews(...args),
}));

import { DeferredProductSchemaJsonLd } from './deferred-product-schema-json-ld';

const baseUrl = 'https://ogabassey.com';

const merchant = {
  id: 'merchant-1',
  business_name: 'Ogabassey',
  slug: 'ogabassey',
  country: 'NG',
  logo_url: 'https://ogabassey.com/logo.png',
} as CachedMerchant;

const singleProduct = {
  id: 'prod-iphone-13',
  name: 'iPhone 13',
  slug: 'iphone-13',
  description:
    'Apple A15 Bionic smartphone with Super Retina XDR OLED display.',
  status: 'active',
  price: 437_500,
  manage_stock: true,
  stock: 4,
  image: 'https://ogabassey.com/iphone-13.avif',
  imageLarge: 'https://ogabassey.com/iphone-13.avif',
  imageHint: '',
  brand: 'Apple',
  gtin: '',
  mpn: '',
  category: 'Smartphones',
  category_slug: 'smartphones',
} as Product;

function parseEmittedJsonLd(container: HTMLElement) {
  const script = container.querySelector('script[type="application/ld+json"]');
  return JSON.parse(script?.textContent ?? '{}') as Record<string, unknown>;
}

describe('DeferredProductSchemaJsonLd verified AggregateRating & Review integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetCachedProductSchemaShipping.mockResolvedValue(undefined);
  });

  it('attaches verified AggregateRating and Review[] on both single Product and multi-variant ProductGroup JSON-LD', async () => {
    mockGetCachedProductSchemaReviews.mockResolvedValue({
      rating: 4.8,
      reviewCount: 14,
      reviews: [
        {
          author: 'Tunde Bakare',
          datePublished: '2026-09-10',
          reviewBody: 'Clean UK-used iPhone 13, battery health 96%.',
          reviewRating: 5,
        },
        {
          author: 'Zainab Musa',
          datePublished: '',
          reviewBody: 'Delivered to Abuja in 2 days.',
          reviewRating: 4,
        },
      ],
    });

    const trustProfile = buildMerchantTrustProfile(merchant, baseUrl);

    // 1. Single Product
    const singleFacts = buildCategoryProductPageFacts({
      product: singleProduct,
      merchant,
      baseUrl,
    });
    const singleRendered = render(
      await DeferredProductSchemaJsonLd({
        acceptedPaymentMethods: ['Card'],
        baseUrl,
        currency: 'NGN',
        derivedSpecData: singleFacts.derivedSpecData,
        merchant,
        product: singleProduct,
        productUrl: singleFacts.productUrl,
        trustProfile,
      })
    );
    const singleSchema = parseEmittedJsonLd(singleRendered.container);
    expect(singleSchema['@type']).toBe('Product');
    expect(singleSchema.aggregateRating).toEqual({
      '@type': 'AggregateRating',
      ratingValue: 4.8,
      reviewCount: 14,
      bestRating: 5,
      worstRating: 1,
    });
    expect(singleSchema.review).toEqual([
      {
        '@type': 'Review',
        author: { '@type': 'Person', name: 'Tunde Bakare' },
        datePublished: '2026-09-10',
        reviewBody: 'Clean UK-used iPhone 13, battery health 96%.',
        reviewRating: {
          '@type': 'Rating',
          ratingValue: 5,
          bestRating: '5',
          worstRating: '1',
        },
      },
      {
        '@type': 'Review',
        author: { '@type': 'Person', name: 'Zainab Musa' },
        reviewBody: 'Delivered to Abuja in 2 days.',
        reviewRating: {
          '@type': 'Rating',
          ratingValue: 4,
          bestRating: '5',
          worstRating: '1',
        },
      },
    ]);

    // 2. Multi-variant ProductGroup
    const variantProduct: Product = {
      ...singleProduct,
      has_variants: true,
      variants: [
        {
          id: 'v-128-starlight',
          product_id: 'prod-iphone-13',
          merchant_id: 'merchant-1',
          condition: 'used',
          price_override: 437_500,
          stock_quantity: 3,
          attributes: { color: 'Starlight', storage: '128GB' },
        },
        {
          id: 'v-256-midnight',
          product_id: 'prod-iphone-13',
          merchant_id: 'merchant-1',
          condition: 'used',
          price_override: 485_000,
          stock_quantity: 2,
          attributes: { color: 'Midnight', storage: '256GB' },
        },
      ],
    };
    const groupFacts = buildCategoryProductPageFacts({
      product: variantProduct,
      merchant,
      baseUrl,
    });
    const groupRendered = render(
      await DeferredProductSchemaJsonLd({
        acceptedPaymentMethods: ['Card'],
        baseUrl,
        currency: 'NGN',
        derivedSpecData: groupFacts.derivedSpecData,
        merchant,
        product: variantProduct,
        productUrl: groupFacts.productUrl,
        trustProfile,
      })
    );
    const groupSchema = parseEmittedJsonLd(groupRendered.container);
    expect(groupSchema['@type']).toBe('ProductGroup');
    expect(groupSchema.aggregateRating).toEqual({
      '@type': 'AggregateRating',
      ratingValue: 4.8,
      reviewCount: 14,
      bestRating: 5,
      worstRating: 1,
    });
    expect(groupSchema.review).toHaveLength(2);
  });

  it('strictly omits aggregateRating and review when reviewCount is 0 — even if stale schema_markup or rating existed', async () => {
    mockGetCachedProductSchemaReviews.mockResolvedValue({
      rating: null,
      reviewCount: 0,
      reviews: [],
    });

    const staleProduct: Product = {
      ...singleProduct,
      rating: 5,
      review_count: 9,
      schema_markup: {
        '@context': 'https://schema.org',
        '@type': 'Product',
        aggregateRating: {
          '@type': 'AggregateRating',
          ratingValue: 5,
          reviewCount: 9,
        },
      },
    };
    const trustProfile = buildMerchantTrustProfile(merchant, baseUrl);
    const facts = buildCategoryProductPageFacts({
      product: staleProduct,
      merchant,
      baseUrl,
    });

    const rendered = render(
      await DeferredProductSchemaJsonLd({
        acceptedPaymentMethods: [],
        baseUrl,
        currency: 'NGN',
        derivedSpecData: facts.derivedSpecData,
        merchant,
        product: staleProduct,
        productUrl: facts.productUrl,
        trustProfile,
      })
    );
    const schema = parseEmittedJsonLd(rendered.container);
    expect(schema['@type']).toBe('Product');
    expect(schema).not.toHaveProperty('aggregateRating');
    expect(schema).not.toHaveProperty('review');
  });

  it('fails open without breaking PDP JSON-LD or emitting fake ratings when review lookup rejects', async () => {
    mockGetCachedProductSchemaReviews.mockRejectedValue(
      new Error('Supabase connection error')
    );

    const trustProfile = buildMerchantTrustProfile(merchant, baseUrl);
    const facts = buildCategoryProductPageFacts({
      product: singleProduct,
      merchant,
      baseUrl,
    });

    const rendered = render(
      await DeferredProductSchemaJsonLd({
        acceptedPaymentMethods: ['Card'],
        baseUrl,
        currency: 'NGN',
        derivedSpecData: facts.derivedSpecData,
        merchant,
        product: singleProduct,
        productUrl: facts.productUrl,
        trustProfile,
      })
    );
    const schema = parseEmittedJsonLd(rendered.container);
    expect(schema['@type']).toBe('Product');
    expect(schema.name).toBe('iPhone 13');
    expect(schema).not.toHaveProperty('aggregateRating');
    expect(schema).not.toHaveProperty('review');
  });
});
