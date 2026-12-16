import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CachedMerchant } from '@/lib/cached-data';
import type { Product } from '@/lib/products';
import { getSubdivisions } from '@/lib/shipping/merchant-rates/subdivisions';
import { resetGiglBenchmarkDiscoveryCacheForTests } from '@/lib/storefront-product/run-gigl-benchmark-discovery';
import { buildMerchantTrustProfile } from '@/lib/storefront-trust/build-merchant-trust-profile';
import { buildCategoryProductPageFacts } from './category-product-structured-data';

const {
  mockAfter,
  mockGetMerchantShippingRates,
  mockGetProviderLocations,
  mockGetProviderQuotes,
} = vi.hoisted(() => ({
  mockAfter: vi.fn(),
  mockGetMerchantShippingRates: vi.fn(),
  mockGetProviderLocations: vi.fn(),
  mockGetProviderQuotes: vi.fn(),
}));

vi.mock('next/server', () => ({
  after: (...args: unknown[]) => mockAfter(...args),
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

import {
  DeferredProductSchemaJsonLd,
  SYNCHRONOUS_PDP_SCHEMA_SHIPPING_BUDGET_MS,
} from './deferred-product-schema-json-ld';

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

const FULL_NG_STATIONS = getSubdivisions('NG').map((subdivision, index) => ({
  city: subdivision.code === 'NG-FC' ? 'Abuja' : `${subdivision.name} Central`,
  state: subdivision.code === 'NG-FC' ? 'Abuja' : subdivision.name,
  stationId: index + 1,
}));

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

describe('DeferredProductSchemaJsonLd decoupled background GIGL cache warming', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    resetGiglBenchmarkDiscoveryCacheForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('detaches a 900ms-expired render without aborting the shared GIGL benchmark so the next request for the same key receives the warmed rate', async () => {
    const quoteSignals: AbortSignal[] = [];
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
        return new Promise((resolve) => {
          setTimeout(
            () =>
              resolve([
                {
                  id: 'q-warm',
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
              ]),
            320
          );
        });
      }
    );

    const trustProfile = buildMerchantTrustProfile(merchant, baseUrl);
    const { derivedSpecData, productUrl } = buildCategoryProductPageFacts({
      product,
      merchant,
      baseUrl,
    });

    // 4 waves x 320ms = 1,280ms total > 900ms render deadline, < 3,600ms benchmark budget
    const firstPending = DeferredProductSchemaJsonLd({
      acceptedPaymentMethods: [],
      baseUrl,
      currency: 'NGN',
      derivedSpecData,
      merchant,
      product,
      productUrl,
      trustProfile,
    });
    // `after()` must be registered synchronously inside the active RSC request scope before any timer fires
    expect(mockAfter).toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(950);
    const firstNode = await firstPending;
    const firstRendered = render(firstNode);
    const firstParsed = JSON.parse(
      firstRendered.container.querySelector(
        'script[type="application/ld+json"]'
      )?.textContent ?? '{}'
    ) as { '@type': string; offers: { shippingDetails?: unknown } };

    // Request #1 flushes base Product JSON-LD at 900ms without cancelling the warming benchmark
    expect(firstParsed['@type']).toBe('Product');
    expect(firstParsed.offers.shippingDetails).toBeUndefined();
    expect(quoteSignals.length).toBeGreaterThan(0);
    expect(quoteSignals.every((signal) => !signal.aborted)).toBe(true);
    firstRendered.unmount();

    // Advance remaining ~450ms so all 43 GIGL benchmark probes complete and warm the cache
    await vi.advanceTimersByTimeAsync(450);
    expect(mockGetProviderQuotes).toHaveBeenCalledTimes(43);

    // Request #2 for the exact same (origin, weight, price) key receives the warmed rate immediately
    const secondNode = await DeferredProductSchemaJsonLd({
      acceptedPaymentMethods: [],
      baseUrl,
      currency: 'NGN',
      derivedSpecData,
      merchant,
      product,
      productUrl,
      trustProfile,
    });
    const secondRendered = render(secondNode);
    const secondParsed = JSON.parse(
      secondRendered.container.querySelector(
        'script[type="application/ld+json"]'
      )?.textContent ?? '{}'
    ) as Record<string, unknown>;
    expect(mockGetProviderQuotes).toHaveBeenCalledTimes(43);
    expect(secondParsed).toMatchObject({
      '@type': 'Product',
      offers: {
        '@type': 'Offer',
        shippingDetails: {
          '@type': 'OfferShippingDetails',
          shippingRate: { maxValue: 6500, currency: 'NGN' },
          shippingDestination: { addressCountry: 'NG' },
        },
      },
    });
    secondRendered.unmount();
  });

  it('allows SYNCHRONOUS_PDP_SCHEMA_SHIPPING_BUDGET_MS headroom for remote Data Cache reads (~260ms) across cold Lambda instances', async () => {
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
            260
          )
        )
    );
    mockGetProviderLocations.mockResolvedValue(FULL_NG_STATIONS);
    mockGetProviderQuotes.mockResolvedValue([
      {
        id: 'q-cached',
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
      deadlineMs: SYNCHRONOUS_PDP_SCHEMA_SHIPPING_BUDGET_MS,
      derivedSpecData,
      merchant,
      product,
      productUrl,
      trustProfile,
    });
    await vi.advanceTimersByTimeAsync(300);
    const rendered = render(await pending);
    const parsed = JSON.parse(
      rendered.container.querySelector('script[type="application/ld+json"]')
        ?.textContent ?? '{}'
    ) as { offers?: { shippingDetails?: { '@type'?: string } } };
    expect(parsed.offers?.shippingDetails?.['@type']).toBe(
      'OfferShippingDetails'
    );
    rendered.unmount();
  });
});
