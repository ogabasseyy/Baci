import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CachedMerchant } from '@/lib/cached-data';
import type { Product } from '@/lib/products';
import { merchantZoneSchemaWarming } from '@/lib/storefront-product/run-merchant-zone-schema-lookup';

const mockFetchCachedMerchantZoneSchemaRates = vi.fn();

vi.mock(
  '@/lib/storefront-product/fetch-cached-merchant-zone-schema-rates',
  () => ({
    fetchCachedMerchantZoneSchemaRates: (...args: unknown[]) =>
      mockFetchCachedMerchantZoneSchemaRates(...args),
  })
);

vi.mock('next/navigation', () => ({
  notFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
  permanentRedirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));

vi.mock('@/components/storefront/ogabassey/pdp/client-islands', () => ({
  OgabasseyPdpBelowFoldIsland: () => <div data-testid="below-fold" />,
}));

vi.mock(
  '@/components/storefront/ogabassey/pdp/generic-product-route-summary',
  () => ({
    GenericProductRouteSummary: () => <div data-testid="generic-summary" />,
  })
);

vi.mock('@/components/storefront/ogabassey/pdp/server-primary-details', () => ({
  OgabasseyPdpServerPrimaryDetails: () => <div data-testid="primary-details" />,
}));

vi.mock(
  '@/components/storefront/ogabassey/seo/semantic-sections-error-boundary',
  () => ({
    SemanticSectionsErrorBoundary: () => null,
  })
);

vi.mock('./ogabassey-pdp-request-scoped-semantic-sections', () => ({
  OgabasseyPdpRequestScopedSemanticSections: () => null,
}));

import { CategoryProductPageContent } from './category-product-page-content';

const merchant = {
  id: 'merchant-1',
  business_name: 'Ogabassey',
  slug: 'ogabassey',
  template_id: 'ogabassey',
  is_published: true,
  payout_currency: 'NGN',
  country: 'NG',
} as CachedMerchant;

const baseProduct = {
  id: 'prod-1',
  name: 'Galaxy S24',
  slug: 'galaxy-s24',
  description: 'Flagship smartphone',
  status: 'active',
  price: 850_000,
  manage_stock: true,
  stock: 5,
  stock_quantity: 5,
  image: 'https://ogabassey.com/s24.jpg',
  imageLarge: 'https://ogabassey.com/s24.jpg',
  imageHint: '',
  brand: 'Samsung',
  gtin: '',
  mpn: '',
  category: 'Smartphones',
  category_slug: 'smartphones',
} as Product;

function parseJsonLdByType(container: HTMLElement, schemaType: string) {
  return Array.from(
    container.querySelectorAll('script[type="application/ld+json"]')
  )
    .map((el) => JSON.parse(el.textContent ?? '{}') as Record<string, unknown>)
    .find((s) => s['@type'] === schemaType);
}

describe('CategoryProductPageContent synchronous merchant shippingDetails', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    merchantZoneSchemaWarming.resetForTests();
  });

  it('nests resolved merchant-zone OfferShippingDetails in synchronous Product and ProductGroup JSON-LD', async () => {
    mockFetchCachedMerchantZoneSchemaRates.mockResolvedValue({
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
    });

    const singleRender = render(
      await CategoryProductPageContent({
        slug: 'ogabassey.com',
        searchParams: Promise.resolve({}),
        productResultPromise: Promise.resolve({
          merchant,
          product: baseProduct,
          categoryMismatch: false,
          needsValuesRedirect: false,
        }),
      })
    );
    expect(parseJsonLdByType(singleRender.container, 'Product')).toMatchObject({
      '@type': 'Product',
      offers: {
        '@type': 'Offer',
        shippingDetails: {
          '@type': 'OfferShippingDetails',
          shippingRate: { value: 4500, currency: 'NGN' },
          shippingDestination: { addressCountry: 'NG' },
        },
      },
    });
    singleRender.unmount();

    const variantRender = render(
      await CategoryProductPageContent({
        slug: 'ogabassey.com',
        searchParams: Promise.resolve({}),
        productResultPromise: Promise.resolve({
          merchant,
          product: {
            ...baseProduct,
            has_variants: true,
            variants: [
              {
                id: 'var-128',
                product_id: 'prod-1',
                merchant_id: 'merchant-1',
                condition: 'new',
                price_override: 850_000,
                stock_quantity: 3,
                attributes: { storage: '128GB' },
              },
              {
                id: 'var-256',
                product_id: 'prod-1',
                merchant_id: 'merchant-1',
                condition: 'new',
                price_override: 920_000,
                stock_quantity: 2,
                attributes: { storage: '256GB' },
              },
            ],
          },
          categoryMismatch: false,
          needsValuesRedirect: false,
        }),
      })
    );
    const groupSchema = parseJsonLdByType(
      variantRender.container,
      'ProductGroup'
    );
    const variants = (groupSchema?.hasVariant ?? []) as Array<{
      offers: { shippingDetails?: unknown };
    }>;
    expect(variants[0]?.offers.shippingDetails).toMatchObject({
      '@type': 'OfferShippingDetails',
      shippingRate: { value: 4500, currency: 'NGN' },
    });
    expect(variants[1]?.offers.shippingDetails).toEqual({
      '@id': expect.stringContaining('#shipping-policy'),
    });
    variantRender.unmount();
  });

  it('caps cold PDP TTFB wait at 150ms while detached background zone warming populates the cache for the next request', async () => {
    vi.useFakeTimers();
    try {
      let cachedZoneResult: unknown = null;
      mockFetchCachedMerchantZoneSchemaRates.mockImplementation(() =>
        cachedZoneResult
          ? Promise.resolve(cachedZoneResult)
          : new Promise((resolve) => {
              setTimeout(() => {
                cachedZoneResult = {
                  rates: [
                    { addressCountry: 'NG', price: 6100, currency: 'NGN' },
                  ],
                  enabledProviderCodes: [],
                  hasConfiguredMerchantRates: true,
                };
                resolve(cachedZoneResult);
              }, 400);
            })
      );

      const pendingSlowPage = CategoryProductPageContent({
        slug: 'ogabassey.com',
        searchParams: Promise.resolve({}),
        productResultPromise: Promise.resolve({
          merchant,
          product: baseProduct,
          categoryMismatch: false,
          needsValuesRedirect: false,
        }),
      });

      await vi.advanceTimersByTimeAsync(160);
      const firstRender = render(await pendingSlowPage);
      expect(parseJsonLdByType(firstRender.container, 'Product')).toMatchObject(
        {
          '@type': 'Product',
          name: 'Galaxy S24',
          offers: { '@type': 'Offer', price: 850_000 },
        }
      );
      firstRender.unmount();

      await vi.advanceTimersByTimeAsync(280);
      const secondRender = render(
        await CategoryProductPageContent({
          slug: 'ogabassey.com',
          searchParams: Promise.resolve({}),
          productResultPromise: Promise.resolve({
            merchant,
            product: baseProduct,
            categoryMismatch: false,
            needsValuesRedirect: false,
          }),
        })
      );
      expect(
        parseJsonLdByType(secondRender.container, 'Product')
      ).toMatchObject({
        '@type': 'Product',
        offers: {
          shippingDetails: {
            '@type': 'OfferShippingDetails',
            shippingRate: { value: 6100, currency: 'NGN' },
          },
        },
      });
      secondRender.unmount();
    } finally {
      vi.useRealTimers();
    }
  });
});
