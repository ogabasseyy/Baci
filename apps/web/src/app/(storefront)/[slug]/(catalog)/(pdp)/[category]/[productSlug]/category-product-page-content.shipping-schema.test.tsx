import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CachedMerchant } from '@/lib/cached-data';
import type { Product } from '@/lib/products';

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

describe('CategoryProductPageContent synchronous merchant shippingDetails', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('nests resolved merchant-zone OfferShippingDetails in the synchronous Product and ProductGroup JSON-LD', async () => {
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

    const singleOfferNode = await CategoryProductPageContent({
      slug: 'ogabassey.com',
      searchParams: Promise.resolve({}),
      productResultPromise: Promise.resolve({
        merchant,
        product: baseProduct,
        categoryMismatch: false,
        needsValuesRedirect: false,
      }),
    });
    const singleRender = render(singleOfferNode);
    const singleScripts = Array.from(
      singleRender.container.querySelectorAll(
        'script[type="application/ld+json"]'
      )
    ).map(
      (el) => JSON.parse(el.textContent ?? '{}') as Record<string, unknown>
    );
    const productSchema = singleScripts.find((s) => s['@type'] === 'Product');
    expect(productSchema).toMatchObject({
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

    const variantNode = await CategoryProductPageContent({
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
    });
    const variantRender = render(variantNode);
    const groupScripts = Array.from(
      variantRender.container.querySelectorAll(
        'script[type="application/ld+json"]'
      )
    ).map(
      (el) => JSON.parse(el.textContent ?? '{}') as Record<string, unknown>
    );
    const groupSchema = groupScripts.find((s) => s['@type'] === 'ProductGroup');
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

  it('includes fast (<150ms) merchant-zone OfferShippingDetails in initial HTML and caps cold PDP TTFB wait at 150ms while keeping synchronous Product JSON-LD', async () => {
    vi.useFakeTimers();
    const parseProductSchema = (container: HTMLElement) =>
      Array.from(
        container.querySelectorAll('script[type="application/ld+json"]')
      )
        .map(
          (el) => JSON.parse(el.textContent ?? '{}') as Record<string, unknown>
        )
        .find((s) => s['@type'] === 'Product');

    try {
      mockFetchCachedMerchantZoneSchemaRates.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            setTimeout(
              () =>
                resolve({
                  rates: [
                    {
                      addressCountry: 'NG',
                      price: 5200,
                      currency: 'NGN',
                      transitDaysMin: 2,
                      transitDaysMax: 4,
                    },
                  ],
                  enabledProviderCodes: [],
                  hasConfiguredMerchantRates: true,
                }),
              80
            );
          })
      );

      const pendingFastZonePage = CategoryProductPageContent({
        slug: 'ogabassey.com',
        searchParams: Promise.resolve({}),
        productResultPromise: Promise.resolve({
          merchant,
          product: baseProduct,
          categoryMismatch: false,
          needsValuesRedirect: false,
        }),
      });

      await vi.advanceTimersByTimeAsync(100);
      const fastRendered = render(await pendingFastZonePage);
      expect(parseProductSchema(fastRendered.container)).toMatchObject({
        '@type': 'Product',
        name: 'Galaxy S24',
        offers: {
          '@type': 'Offer',
          shippingDetails: {
            '@type': 'OfferShippingDetails',
            shippingRate: { value: 5200, currency: 'NGN' },
          },
        },
      });
      fastRendered.unmount();

      mockFetchCachedMerchantZoneSchemaRates.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            setTimeout(
              () =>
                resolve({
                  rates: [],
                  enabledProviderCodes: [],
                  hasConfiguredMerchantRates: false,
                }),
              1500
            );
          })
      );

      const pendingHungPage = CategoryProductPageContent({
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
      const rendered = render(await pendingHungPage);
      expect(parseProductSchema(rendered.container)).toMatchObject({
        '@type': 'Product',
        name: 'Galaxy S24',
        offers: {
          '@type': 'Offer',
          price: 850_000,
        },
      });
      rendered.unmount();
    } finally {
      vi.useRealTimers();
    }
  });
});
