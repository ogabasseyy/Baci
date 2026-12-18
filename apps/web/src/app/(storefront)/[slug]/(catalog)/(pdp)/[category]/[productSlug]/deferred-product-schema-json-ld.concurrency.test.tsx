import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CachedMerchant } from '@/lib/cached-data';
import type { Product } from '@/lib/products';
import { getSubdivisions } from '@/lib/shipping/merchant-rates/subdivisions';
import { giglMerchantProbeBudget } from '@/lib/storefront-product/gigl-merchant-probe-budget';
import { resetGiglBenchmarkDiscoveryCacheForTests } from '@/lib/storefront-product/run-gigl-benchmark-discovery';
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

const FULL_NG_STATIONS = getSubdivisions('NG').map((subdivision, index) => ({
  city: subdivision.code === 'NG-FC' ? 'Abuja' : `${subdivision.name} Central`,
  state: subdivision.code === 'NG-FC' ? 'Abuja' : subdivision.name,
  stationId: index + 1,
}));

function makeProduct(id: string, price: number): Product {
  return {
    id,
    name: `Phone ${id}`,
    slug: `phone-${id}`,
    description: 'Flagship smartphone',
    status: 'active',
    price,
    manage_stock: false,
    stock: 0,
    image: `https://ogabassey.com/${id}.jpg`,
    imageLarge: `https://ogabassey.com/${id}.jpg`,
    imageHint: '',
    brand: 'Apple',
    gtin: '',
    mpn: '',
    category: 'Smartphones',
    category_slug: 'smartphones',
    weight_value: 400,
    weight_unit: 'g',
  } as Product;
}

describe('DeferredProductSchemaJsonLd concurrent GIGL discovery joining & queuing', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    resetGiglBenchmarkDiscoveryCacheForTests();
    mockGetMerchantShippingRates.mockResolvedValue({
      zones: [],
      locations: [],
      rates: [],
      enabledProviderCodes: ['GIGL'],
    });
    mockGetProviderLocations.mockResolvedValue(FULL_NG_STATIONS);
    mockGetProviderQuotes.mockImplementation(
      () =>
        new Promise((resolve) => {
          setTimeout(
            () =>
              resolve([
                {
                  id: 'q-ok',
                  provider: 'GIGL',
                  serviceTier: 'GoStandard',
                  carrierName: 'GIG Logistics',
                  displayName: 'GIGL Door',
                  estimatedDays: 3,
                  minDays: 1,
                  maxDays: 3,
                  price: 6800,
                  currency: 'NGN',
                  pickupIncluded: true,
                  insuranceIncluded: true,
                  isStationPickup: false,
                  expiresAt: new Date(),
                },
              ]),
            20
          );
        })
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('delivers OfferShippingDetails to all simultaneous PDP renders across distinct and shared benchmark keys under fake timers', async () => {
    const secondMerchant = { ...merchant, id: 'merchant-2' };
    const entries = [
      { merchant, product: makeProduct('p1', 810_000) },
      { merchant, product: makeProduct('p2', 920_000) },
      { merchant: secondMerchant, product: makeProduct('p3', 1_050_000) },
      { merchant, product: makeProduct('p4-shared-with-p1', 810_000) },
    ];

    const pendingNodes = Promise.all(
      entries.map(({ merchant: itemMerchant, product }) => {
        const trustProfile = buildMerchantTrustProfile(itemMerchant, baseUrl);
        const { derivedSpecData, productUrl } = buildCategoryProductPageFacts({
          product,
          merchant: itemMerchant,
          baseUrl,
        });
        return DeferredProductSchemaJsonLd({
          acceptedPaymentMethods: [],
          baseUrl,
          currency: 'NGN',
          derivedSpecData,
          merchant: itemMerchant,
          product,
          productUrl,
          trustProfile,
        });
      })
    );

    await vi.advanceTimersByTimeAsync(500);
    const nodes = await pendingNodes;

    for (const node of nodes) {
      const rendered = render(node);
      const parsed = JSON.parse(
        rendered.container.querySelector('script[type="application/ld+json"]')
          ?.textContent ?? '{}'
      ) as Record<string, unknown>;
      expect(parsed).toMatchObject({
        '@type': 'Product',
        offers: {
          '@type': 'Offer',
          shippingDetails: {
            '@type': 'OfferShippingDetails',
            shippingRate: { maxValue: 6800, currency: 'NGN' },
            shippingDestination: { addressCountry: 'NG' },
          },
        },
      });
      rendered.unmount();
    }
  });

  it('bounds total live GIGL provider quote calls per merchant during a large multi-product catalog crawl', async () => {
    const trustProfile = buildMerchantTrustProfile(merchant, baseUrl);
    const crawlProducts = Array.from({ length: 10 }, (_, idx) =>
      makeProduct(`crawl-${idx}`, 500_000 + idx * 50_000)
    );

    const pendingNodes = Promise.all(
      crawlProducts.map((product) => {
        const { derivedSpecData, productUrl } = buildCategoryProductPageFacts({
          product,
          merchant,
          baseUrl,
        });
        return DeferredProductSchemaJsonLd({
          acceptedPaymentMethods: [],
          baseUrl,
          currency: 'NGN',
          derivedSpecData,
          merchant,
          product,
          productUrl,
          trustProfile,
        });
      })
    );

    await vi.advanceTimersByTimeAsync(1000);
    const nodes = await pendingNodes;

    // 2 discoveries/merchant x 43 probes = 86 bounded provider calls (not 10 x 43 = 430),
    // while ceiling-tier sharing delivers OfferShippingDetails to all 6 products in <=750k tiers!
    expect(mockGetProviderQuotes).toHaveBeenCalledTimes(
      giglMerchantProbeBudget.MAX_DISCOVERIES_PER_MERCHANT_WINDOW * 43
    );

    let withShippingCount = 0;
    for (const node of nodes) {
      const rendered = render(node);
      const parsed = JSON.parse(
        rendered.container.querySelector('script[type="application/ld+json"]')
          ?.textContent ?? '{}'
      ) as { '@type': string; offers?: { shippingDetails?: unknown } };
      expect(parsed['@type']).toBe('Product');
      if (parsed.offers?.shippingDetails) {
        withShippingCount += 1;
      }
      rendered.unmount();
    }
    expect(withShippingCount).toBe(6);
  });
});
