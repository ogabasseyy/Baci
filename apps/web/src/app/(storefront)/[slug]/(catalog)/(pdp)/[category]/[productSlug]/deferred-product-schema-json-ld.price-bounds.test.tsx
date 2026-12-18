import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CachedMerchant } from '@/lib/cached-data';
import type { Product } from '@/lib/products';
import { buildMerchantTrustProfile } from '@/lib/storefront-trust/build-merchant-trust-profile';
import { buildCategoryProductPageFacts } from './category-product-structured-data';

const mockGetCachedProductSchemaShipping = vi.fn();

vi.mock('@/lib/storefront-product/get-cached-product-schema-shipping', () => ({
  getCachedProductSchemaShipping: (...args: unknown[]) =>
    mockGetCachedProductSchemaShipping(...args),
}));
vi.mock('@/lib/storefront-product/get-cached-product-schema-reviews', () => ({
  getCachedProductSchemaReviews: () => Promise.resolve(undefined),
}));

import { DeferredProductSchemaJsonLd } from './deferred-product-schema-json-ld';

const baseUrl = 'https://ogabassey.com';

const merchant = {
  id: 'merchant-1',
  business_name: 'Ogabassey',
  slug: 'ogabassey',
  country: 'NG',
  business_address: '2 Olaide Tomori St, Ikeja, Lagos',
  registered_address: {
    street: '2 Olaide Tomori St',
    city: 'Ikeja',
    state: 'Lagos',
    country: 'NG',
  },
  state_code: 'NG-LA',
} as CachedMerchant & { state_code?: string };

describe('DeferredProductSchemaJsonLd purchasable-only OfferShippingDetails parity', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('includes all in-stock variant prices and defaults null catalog weight_value to 1 kg while hoisting @id OfferShippingDetails with maxValue across multi-variant ProductGroup', async () => {
    const cellularProductWithNullWeightAndMultiPriceVariants = {
      id: 'prod-cellular-1',
      name: 'iPhone 13',
      slug: 'iphone-13',
      description: '5G SIM + eSIM smartphone',
      status: 'active',
      price: 397_727.28,
      manage_stock: false,
      stock: 0,
      image: 'https://ogabassey.com/iphone-13.jpg',
      imageLarge: 'https://ogabassey.com/iphone-13.jpg',
      imageHint: '',
      brand: 'Apple',
      gtin: '',
      mpn: '',
      category: 'Smartphones',
      category_slug: 'smartphones',
      weight_value: null,
      weight_unit: 'kg',
      has_variants: true,
      variants: [
        {
          id: 'var-128gb',
          merchant_id: 'merchant-1',
          product_id: 'prod-cellular-1',
          price_override: 397_727.28,
          stock_quantity: 5,
          attributes: { storage: '128GB', color: 'Midnight' },
        },
        {
          id: 'var-512gb',
          merchant_id: 'merchant-1',
          product_id: 'prod-cellular-1',
          price_override: 515_000,
          stock_quantity: 3,
          attributes: { storage: '512GB', color: 'Starlight' },
        },
      ],
    } as unknown as Product;

    const trustProfile = buildMerchantTrustProfile(merchant, baseUrl);
    const { derivedSpecData, productUrl } = buildCategoryProductPageFacts({
      product: cellularProductWithNullWeightAndMultiPriceVariants,
      merchant,
      baseUrl,
    });
    mockGetCachedProductSchemaShipping.mockResolvedValue({
      '@type': 'OfferShippingDetails',
      shippingRate: {
        '@type': 'MonetaryAmount',
        maxValue: 21_200,
        currency: 'NGN',
      },
      shippingDestination: {
        '@type': 'DefinedRegion',
        addressCountry: 'NG',
      },
    });

    const node = await DeferredProductSchemaJsonLd({
      acceptedPaymentMethods: ['Card'],
      baseUrl,
      currency: 'NGN',
      derivedSpecData,
      merchant,
      product: cellularProductWithNullWeightAndMultiPriceVariants,
      productUrl,
      trustProfile,
    });
    const { container } = render(node);

    expect(mockGetCachedProductSchemaShipping).toHaveBeenCalledWith(
      expect.objectContaining({
        minProductPrice: 397_727.28,
        maxProductPrice: 515_000,
        weightKg: 1,
      })
    );
    const script = container.querySelector(
      'script[type="application/ld+json"]'
    );
    const parsed = JSON.parse(script?.textContent ?? '{}') as {
      '@type': string;
      hasVariant: Array<{ offers: Record<string, unknown> }>;
    };
    expect(parsed['@type']).toBe('ProductGroup');
    expect(parsed.hasVariant[0]?.offers.shippingDetails).toEqual({
      '@type': 'OfferShippingDetails',
      '@id': `${productUrl}#shipping-policy`,
      shippingRate: {
        '@type': 'MonetaryAmount',
        maxValue: 21_200,
        currency: 'NGN',
      },
      shippingDestination: {
        '@type': 'DefinedRegion',
        addressCountry: 'NG',
      },
    });
    expect(parsed.hasVariant[1]?.offers.shippingDetails).toEqual({
      '@id': `${productUrl}#shipping-policy`,
    });
  });

  it('excludes heavier/differently-priced out-of-stock variants from price/weight gates AND omits shippingDetails on out-of-stock variant Offers', async () => {
    const productWithSoldOutHeavyVariant = {
      id: 'prod-mixed-stock',
      name: 'Galaxy S24',
      slug: 'galaxy-s24',
      description: 'Flagship smartphone',
      status: 'active',
      price: 950_000,
      manage_stock: true,
      stock: 5,
      image: 'https://ogabassey.com/galaxy-s24.jpg',
      imageLarge: 'https://ogabassey.com/galaxy-s24.jpg',
      imageHint: '',
      brand: 'Samsung',
      gtin: '',
      mpn: '',
      category: 'Smartphones',
      category_slug: 'smartphones',
      weight_value: 0.4,
      weight_unit: 'kg',
      has_variants: true,
      variants: [
        {
          id: 'var-sold-out-heavy',
          merchant_id: 'merchant-1',
          product_id: 'prod-mixed-stock',
          price_override: 1_800_000,
          stock_quantity: 0,
          attributes: { storage: '1TB', weight: '2kg' },
        },
        {
          id: 'var-in-stock-1',
          merchant_id: 'merchant-1',
          product_id: 'prod-mixed-stock',
          price_override: 950_000,
          stock_quantity: 4,
          attributes: { storage: '256GB', color: 'Black' },
        },
        {
          id: 'var-in-stock-2',
          merchant_id: 'merchant-1',
          product_id: 'prod-mixed-stock',
          price_override: 950_000,
          stock_quantity: 2,
          attributes: { storage: '256GB', color: 'Silver' },
        },
      ],
    } as unknown as Product;

    const trustProfile = buildMerchantTrustProfile(merchant, baseUrl);
    const { derivedSpecData, productUrl } = buildCategoryProductPageFacts({
      product: productWithSoldOutHeavyVariant,
      merchant,
      baseUrl,
    });
    mockGetCachedProductSchemaShipping.mockResolvedValue({
      '@type': 'OfferShippingDetails',
      shippingRate: {
        '@type': 'MonetaryAmount',
        value: 6500,
        currency: 'NGN',
      },
      shippingDestination: {
        '@type': 'DefinedRegion',
        addressCountry: 'NG',
      },
    });

    const node = await DeferredProductSchemaJsonLd({
      acceptedPaymentMethods: ['Card'],
      baseUrl,
      currency: 'NGN',
      derivedSpecData,
      merchant,
      product: productWithSoldOutHeavyVariant,
      productUrl,
      trustProfile,
    });
    const { container } = render(node);

    expect(mockGetCachedProductSchemaShipping).toHaveBeenCalledWith(
      expect.objectContaining({
        minProductPrice: 950_000,
        maxProductPrice: 950_000,
        weightKg: 0.4,
      })
    );

    const script = container.querySelector(
      'script[type="application/ld+json"]'
    );
    const parsed = JSON.parse(script?.textContent ?? '{}') as {
      hasVariant: Array<{ sku: string; offers: Record<string, unknown> }>;
    };
    expect(parsed.hasVariant[0]?.sku).toBe('var-sold-out-heavy');
    expect(parsed.hasVariant[0]?.offers).not.toHaveProperty('shippingDetails');
    expect(parsed.hasVariant[1]?.offers.shippingDetails).toMatchObject({
      '@type': 'OfferShippingDetails',
      '@id': `${productUrl}#shipping-policy`,
    });
    expect(parsed.hasVariant[2]?.offers.shippingDetails).toEqual({
      '@id': `${productUrl}#shipping-policy`,
    });
  });
});
