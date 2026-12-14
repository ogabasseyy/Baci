import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CachedMerchant } from '@/lib/cached-data';
import type { Product } from '@/lib/products';
import { buildMerchantTrustProfile } from '@/lib/storefront-trust/build-merchant-trust-profile';
import { buildCategoryProductPageFacts } from './category-product-structured-data';

const { mockGetMerchantShippingRates, mockGetProviderQuotes } = vi.hoisted(
  () => ({
    mockGetMerchantShippingRates: vi.fn(),
    mockGetProviderQuotes: vi.fn(),
  })
);

vi.mock('next/cache', () => ({
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
}));

vi.mock('@/lib/public-supabase-client', () => ({
  getPublicSupabaseClient: () => ({}),
}));

vi.mock('@/lib/shipping/merchant-rates/get-merchant-shipping-rates', () => ({
  getMerchantShippingRatesOrThrow: (...args: unknown[]) =>
    mockGetMerchantShippingRates(...args),
}));

vi.mock('@/lib/shipping/providers/gigl.constants', () => ({
  isGiglRuntimeConfigured: () => true,
}));

vi.mock('@/lib/shipping', () => ({
  shippingService: {
    getProviderLocations: vi.fn().mockResolvedValue([]),
    getProviderQuotes: (...args: unknown[]) => mockGetProviderQuotes(...args),
  },
}));

import { DeferredProductSchemaJsonLd } from './deferred-product-schema-json-ld';

const baseUrl = 'https://ogabassey.com';

const merchant = {
  id: 'merchant-1',
  business_name: 'Ogabassey',
  slug: 'ogabassey',
  country: 'NG',
  business_address: '2 Olaide Tomori St, Ikeja, Lagos',
  phone: '+2348146978921',
  state_code: 'NG-LA',
} as CachedMerchant & { state_code?: string };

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

describe('DeferredProductSchemaJsonLd deadline abort outside use cache', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('aborts getCachedProductSchemaShipping signal at 900ms and prevents GIGL fan-out from starting after deadline', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      mockGetMerchantShippingRates.mockImplementation(
        () =>
          new Promise((resolve) =>
            setTimeout(
              () =>
                resolve({
                  zones: [],
                  locations: [],
                  rates: [],
                  enabledProviderCodes: ['GIGL'],
                }),
              1_100
            )
          )
      );

      const trustProfile = buildMerchantTrustProfile(merchant, baseUrl);
      const { derivedSpecData, productUrl } = buildCategoryProductPageFacts({
        product,
        merchant,
        baseUrl,
      });

      const pending = DeferredProductSchemaJsonLd({
        acceptedPaymentMethods: [],
        baseUrl,
        currency: 'NGN',
        derivedSpecData,
        merchant,
        product,
        productUrl,
        trustProfile,
      });

      await vi.advanceTimersByTimeAsync(1_200);
      const node = await pending;
      const { container } = render(node);

      expect(mockGetProviderQuotes).not.toHaveBeenCalled();
      const script = container.querySelector(
        'script[type="application/ld+json"]'
      );
      expect(script?.textContent).toContain('"name":"iPhone 15"');
    } finally {
      warn.mockRestore();
    }
  });
});
