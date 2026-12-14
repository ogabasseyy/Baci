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

import { getSubdivisions } from '@/lib/shipping/merchant-rates/subdivisions';
import { DeferredProductSchemaJsonLd } from './deferred-product-schema-json-ld';

const FULL_NG_STATIONS = getSubdivisions('NG').map((subdivision, index) => ({
  city: subdivision.code === 'NG-FC' ? 'Abuja' : `${subdivision.name} Central`,
  state: subdivision.code === 'NG-FC' ? 'Abuja' : subdivision.name,
  stationId: index + 1,
}));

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

describe('DeferredProductSchemaJsonLd deadline abort propagation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('aborts in-flight GIGL benchmark quote signals at 900ms and releases discovery slots for subsequent PDPs', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const quoteSignals: AbortSignal[] = [];
    try {
      mockGetMerchantShippingRates.mockResolvedValue({
        zones: [],
        locations: [],
        rates: [],
        enabledProviderCodes: ['GIGL'],
      });
      mockGetProviderLocations.mockResolvedValue(FULL_NG_STATIONS);
      mockGetProviderQuotes.mockImplementation(
        (_provider: string, req: { signal?: AbortSignal }) => {
          if (req.signal) {
            quoteSignals.push(req.signal);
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
      expect(
        container.querySelector('script[type="application/ld+json"]')
          ?.textContent
      ).toContain('"name":"iPhone 15"');

      // Verify concurrency slot was released so the next PDP can quote GIGL
      mockGetProviderQuotes.mockResolvedValue([
        {
          id: 'q-next',
          provider: 'GIGL',
          serviceTier: 'GoStandard',
          carrierName: 'GIG Logistics',
          displayName: 'GIGL Door',
          estimatedDays: 3,
          minDays: 1,
          maxDays: 3,
          price: 6500,
          currency: 'NGN',
          pickupIncluded: true,
          insuranceIncluded: true,
          isStationPickup: false,
          expiresAt: new Date(),
        },
      ]);
      const nextNode = await DeferredProductSchemaJsonLd({
        acceptedPaymentMethods: [],
        baseUrl,
        currency: 'NGN',
        derivedSpecData,
        merchant,
        product: { ...product, price: 880_000 },
        productUrl,
        trustProfile,
      });
      const nextRendered = render(nextNode);
      expect(
        nextRendered.container.querySelector(
          'script[type="application/ld+json"]'
        )?.textContent
      ).toContain('"value":6500');
    } finally {
      warn.mockRestore();
    }
  });
});
