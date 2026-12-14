import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CachedMerchant } from '@/lib/cached-data';
import type { Product } from '@/lib/products';
import { buildMerchantTrustProfile } from '@/lib/storefront-trust/build-merchant-trust-profile';
import { buildCategoryProductPageFacts } from './category-product-structured-data';

const {
  mockGetMerchantShippingRates,
  mockGetProviderLocations,
  mockGetProviderQuotes,
} = vi.hoisted(() => ({
  mockGetMerchantShippingRates: vi.fn(),
  mockGetProviderLocations: vi.fn(),
  mockGetProviderQuotes: vi.fn(),
}));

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
    getProviderLocations: (...args: unknown[]) =>
      mockGetProviderLocations(...args),
    getProviderQuotes: (...args: unknown[]) => mockGetProviderQuotes(...args),
  },
}));

import { GIGL_NIGERIA_BENCHMARK_DESTINATIONS } from '@/lib/storefront-product/fetch-cached-gigl-schema-benchmark-rates';
import { DeferredProductSchemaJsonLd } from './deferred-product-schema-json-ld';

const baseUrl = 'https://ogabassey.com';

const merchant = {
  id: 'merchant-1',
  business_name: 'Ogabassey',
  slug: 'ogabassey',
  country: 'NG',
  business_address: '2 Olaide Tomori St, Ikeja, Lagos',
  phone: '+2348146978921',
  registered_address: {
    street: '2 Olaide Tomori St',
    city: 'Ikeja',
    state: 'Lagos',
    country: 'NG',
  },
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

describe('DeferredProductSchemaJsonLd deadline abort propagation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('aborts in-flight GIGL provider quote requests when the 900ms overall SSR deadline expires', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const quoteSignals: AbortSignal[] = [];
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
              300
            )
          )
      );
      mockGetProviderLocations.mockResolvedValue(
        GIGL_NIGERIA_BENCHMARK_DESTINATIONS.map((dest, index) => ({
          city: dest.city,
          state: dest.state,
          stationId: index + 1,
        }))
      );
      mockGetProviderQuotes.mockImplementation(
        (
          _provider: string,
          _req: unknown,
          options?: { signal?: AbortSignal }
        ) => {
          if (options?.signal) {
            quoteSignals.push(options.signal);
          }
          return new Promise(() => undefined);
        }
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

      await vi.advanceTimersByTimeAsync(950);
      const node = await pending;
      const { container } = render(node);

      expect(quoteSignals).toHaveLength(6);
      expect(quoteSignals.every((signal) => signal.aborted)).toBe(true);
      const script = container.querySelector(
        'script[type="application/ld+json"]'
      );
      expect(script?.textContent).toContain('"name":"iPhone 15"');
    } finally {
      warn.mockRestore();
    }
  });
});
