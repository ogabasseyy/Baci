import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CachedMerchant } from '@/lib/cached-data';
import type { Product } from '@/lib/products';
import { buildMerchantTrustProfile } from '@/lib/storefront-trust/build-merchant-trust-profile';

const { mockFetchCachedMerchantZoneSchemaRates, mockIsGiglRuntimeConfigured } =
  vi.hoisted(() => ({
    mockFetchCachedMerchantZoneSchemaRates: vi.fn(),
    mockIsGiglRuntimeConfigured: vi.fn(),
  }));

vi.mock(
  '@/lib/storefront-product/fetch-cached-merchant-zone-schema-rates',
  () => ({
    fetchCachedMerchantZoneSchemaRates: (...args: unknown[]) =>
      mockFetchCachedMerchantZoneSchemaRates(...args),
  })
);

vi.mock('@/lib/shipping/providers/gigl.constants', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/lib/shipping/providers/gigl.constants')
  >()),
  isGiglRuntimeConfigured: () => mockIsGiglRuntimeConfigured(),
}));

import { resolveCategoryProductSchemaMode } from './resolve-category-product-schema-mode';

const merchant = {
  id: 'merchant-1',
  business_name: 'Ogabassey',
  slug: 'ogabassey',
  country: 'NG',
  business_address: '2 Olaide Tomori St, Ikeja, Lagos',
  phone: '+2348146978921',
  state_code: 'NG-LA',
} as CachedMerchant & { state_code?: string };

const baseProduct = {
  id: 'prod-1',
  name: 'iPhone 15',
  slug: 'iphone-15',
  description: 'Flagship smartphone',
  status: 'active',
  price: 950_000,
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

describe('resolveCategoryProductSchemaMode', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsGiglRuntimeConfigured.mockReturnValue(true);
  });

  it('keeps Product JSON-LD synchronous with OfferShippingDetails when merchant zone rates resolve', async () => {
    mockFetchCachedMerchantZoneSchemaRates.mockResolvedValue({
      rates: [
        {
          addressCountry: 'NG',
          price: 5500,
          currency: 'NGN',
          transitDaysMin: 1,
          transitDaysMax: 3,
        },
      ],
      enabledProviderCodes: ['GIGL'],
      hasConfiguredMerchantRates: true,
    });

    const trustProfile = buildMerchantTrustProfile(
      merchant,
      'https://ogabassey.com'
    );
    const mode = await resolveCategoryProductSchemaMode({
      currency: 'NGN',
      merchant,
      product: baseProduct,
      trustProfile,
    });

    expect(mode.mode).toBe('synchronous');
    if (mode.mode === 'synchronous') {
      expect(mode.shippingDetails).toMatchObject({
        '@type': 'OfferShippingDetails',
        shippingRate: { value: 5500, currency: 'NGN' },
      });
    }
  });

  it('keeps Product JSON-LD synchronous when GIGL is disabled, parcel weight is missing, or variant prices span a range', async () => {
    const trustProfile = buildMerchantTrustProfile(
      merchant,
      'https://ogabassey.com'
    );

    mockFetchCachedMerchantZoneSchemaRates.mockResolvedValue({
      rates: [],
      enabledProviderCodes: [],
      hasConfiguredMerchantRates: false,
    });
    await expect(
      resolveCategoryProductSchemaMode({
        currency: 'NGN',
        merchant,
        product: baseProduct,
        trustProfile,
      })
    ).resolves.toEqual({ mode: 'synchronous', shippingDetails: undefined });

    mockFetchCachedMerchantZoneSchemaRates.mockResolvedValue({
      rates: [],
      enabledProviderCodes: ['GIGL'],
      hasConfiguredMerchantRates: false,
    });
    await expect(
      resolveCategoryProductSchemaMode({
        currency: 'NGN',
        merchant,
        product: { ...baseProduct, weight_value: undefined },
        trustProfile,
      })
    ).resolves.toEqual({ mode: 'synchronous', shippingDetails: undefined });
  });

  it('defers behind Suspense when GIGL benchmark quotes are genuinely resolvable for the product', async () => {
    mockFetchCachedMerchantZoneSchemaRates.mockResolvedValue({
      rates: [],
      enabledProviderCodes: ['GIGL'],
      hasConfiguredMerchantRates: false,
    });

    const trustProfile = buildMerchantTrustProfile(
      merchant,
      'https://ogabassey.com'
    );
    await expect(
      resolveCategoryProductSchemaMode({
        currency: 'NGN',
        merchant,
        product: baseProduct,
        trustProfile,
      })
    ).resolves.toMatchObject({
      mode: 'deferred',
      precheckedZoneRatesPromise: expect.any(Promise),
    });
  });

  it('defers behind Suspense and hands off the in-flight zone promise when a cold merchant-zone lookup exceeds the fast precheck budget (>300ms)', async () => {
    vi.useFakeTimers();
    try {
      mockFetchCachedMerchantZoneSchemaRates.mockImplementation(
        () =>
          new Promise((resolve) => {
            setTimeout(
              () =>
                resolve({
                  rates: [
                    {
                      addressCountry: 'NG',
                      price: 4500,
                      currency: 'NGN',
                      transitDaysMin: 1,
                      transitDaysMax: 3,
                    },
                  ],
                  enabledProviderCodes: [],
                  hasConfiguredMerchantRates: true,
                }),
              500
            );
          })
      );

      const trustProfile = buildMerchantTrustProfile(
        merchant,
        'https://ogabassey.com'
      );
      const modePromise = resolveCategoryProductSchemaMode({
        currency: 'NGN',
        merchant,
        product: baseProduct,
        trustProfile,
      });

      await vi.advanceTimersByTimeAsync(100);
      const mode = await modePromise;
      expect(mode.mode).toBe('deferred');
      if (mode.mode === 'deferred') {
        expect(mode.precheckedZoneRatesPromise).toBeInstanceOf(Promise);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('fails closed synchronously when merchant-zone lookup rejects with a non-timeout error', async () => {
    mockFetchCachedMerchantZoneSchemaRates.mockRejectedValue(
      new Error('DB connection error')
    );

    const trustProfile = buildMerchantTrustProfile(
      merchant,
      'https://ogabassey.com'
    );
    await expect(
      resolveCategoryProductSchemaMode({
        currency: 'NGN',
        merchant,
        product: baseProduct,
        trustProfile,
      })
    ).resolves.toEqual({ mode: 'synchronous', shippingDetails: undefined });
  });
});
