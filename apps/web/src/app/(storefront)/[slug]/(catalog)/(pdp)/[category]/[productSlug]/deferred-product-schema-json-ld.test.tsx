import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CachedMerchant } from '@/lib/cached-data';
import type { Product } from '@/lib/products';
import { buildMerchantTrustProfile } from '@/lib/storefront-trust/build-merchant-trust-profile';

const mockGetCachedProductSchemaShipping = vi.fn();

vi.mock('@/lib/storefront-product/get-cached-product-schema-shipping', () => ({
  getCachedProductSchemaShipping: (...args: unknown[]) =>
    mockGetCachedProductSchemaShipping(...args),
}));

vi.mock('@/lib/korapay', () => ({
  isKorapayConfigured: () => true,
}));

vi.mock('@/lib/paystack', () => ({
  isPaystackConfigured: () => true,
}));

import { DeferredProductSchemaJsonLd } from './deferred-product-schema-json-ld';

const merchant = {
  id: 'merchant-1',
  business_name: 'Ogabassey',
  slug: 'ogabassey',
  country: 'NG',
  logo_url: 'https://ogabassey.com/logo.png',
  business_address: '2 Olaide Tomori St, Ikeja, Lagos',
  phone: '+2348146978921',
} as CachedMerchant;

const product = {
  id: 'prod-1',
  name: 'iPhone 15',
  slug: 'iphone-15',
  description: 'A16 Bionic smartphone',
  status: 'active',
  price: 950000,
  manage_stock: false,
  stock: 0,
  image: 'https://ogabassey.com/iphone-15.jpg',
  imageLarge: 'https://ogabassey.com/iphone-15.jpg',
  imageHint: '',
  brand: 'Apple',
  gtin: '',
  mpn: '',
  category: 'Smartphones',
  category_slug: 'smartphones',
  weight_value: 400,
  weight_unit: 'g',
} as Product;

describe('DeferredProductSchemaJsonLd', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('passes checkout business_address origin and converted kg weight to schema shipping resolver', async () => {
    const trustProfile = buildMerchantTrustProfile(
      merchant,
      'https://ogabassey.com'
    );
    mockGetCachedProductSchemaShipping.mockResolvedValue({
      '@type': 'OfferShippingDetails',
      shippingRate: {
        '@type': 'MonetaryAmount',
        value: 4900,
        currency: 'NGN',
      },
      shippingDestination: {
        '@type': 'DefinedRegion',
        addressCountry: 'NG',
      },
      deliveryTime: {
        '@type': 'ShippingDeliveryTime',
        handlingTime: {
          '@type': 'QuantitativeValue',
          minValue: 0,
          maxValue: 1,
          unitCode: 'DAY',
        },
        transitTime: {
          '@type': 'QuantitativeValue',
          minValue: 1,
          maxValue: 2,
          unitCode: 'DAY',
        },
      },
    });

    const { container } = render(
      await DeferredProductSchemaJsonLd({
        baseUrl: 'https://ogabassey.com',
        currency: 'NGN',
        merchant,
        product,
        trustProfile,
      })
    );

    expect(mockGetCachedProductSchemaShipping).toHaveBeenCalledWith({
      merchantId: 'merchant-1',
      country: 'NG',
      currency: 'NGN',
      merchantBusinessAddress: '2 Olaide Tomori St, Ikeja, Lagos',
      merchantBusinessName: 'Ogabassey',
      merchantPhone: '+2348146978921',
      productPrice: 950000,
      minProductPrice: 950000,
      maxProductPrice: 950000,
      weightKg: 0.4,
      trustProfile,
    });
    const script = container.querySelector(
      'script[type="application/ld+json"]'
    );
    expect(script?.textContent).toContain('"@type":"Product"');
    expect(script?.textContent).toContain('"@type":"OfferShippingDetails"');
  });

  it('emits synchronous Product JSON-LD in initial HTML using fallback trustProfile when shipping lookup exceeds the SSR budget', async () => {
    const trustProfile = buildMerchantTrustProfile(
      merchant,
      'https://ogabassey.com'
    );
    mockGetCachedProductSchemaShipping.mockImplementation(
      () => new Promise(() => {})
    );

    const { container } = render(
      await DeferredProductSchemaJsonLd({
        baseUrl: 'https://ogabassey.com',
        currency: 'NGN',
        merchant,
        product,
        shippingLookupBudgetMs: 15,
        trustProfile,
      })
    );

    const script = container.querySelector(
      'script[type="application/ld+json"]'
    );
    expect(script?.textContent).toContain('"@type":"Product"');
    expect(script?.textContent).toContain('"name":"iPhone 15"');
  });
});
