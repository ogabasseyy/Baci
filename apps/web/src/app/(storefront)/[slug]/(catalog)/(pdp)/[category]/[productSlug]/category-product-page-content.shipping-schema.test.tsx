import { PassThrough } from 'node:stream';
import type { ReactNode } from 'react';
import { renderToPipeableStream } from 'react-dom/server';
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
vi.mock('@/lib/storefront-product/get-cached-product-schema-reviews', () => ({
  getCachedProductSchemaReviews: () => Promise.resolve(undefined),
}));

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

function streamPdpElement(element: ReactNode) {
  const chunks: Buffer[] = [];
  const passThrough = new PassThrough();
  let resolveShellReady: (() => void) | undefined;
  const shellReadyPromise = new Promise<void>((resolve) => {
    resolveShellReady = resolve;
  });
  const fullHtmlPromise = new Promise<string>((resolve, reject) => {
    passThrough.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
    });
    passThrough.on('end', () => {
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    passThrough.on('error', reject);
  });
  const { pipe } = renderToPipeableStream(element, {
    onShellReady() {
      resolveShellReady?.();
      pipe(passThrough);
    },
  });
  return { shellReadyPromise, fullHtmlPromise };
}

function renderPdp(product: Product = baseProduct) {
  return CategoryProductPageContent({
    slug: 'ogabassey.com',
    searchParams: Promise.resolve({}),
    productResultPromise: Promise.resolve({
      merchant,
      product,
      categoryMismatch: false,
      needsValuesRedirect: false,
    }),
  });
}

function parseJsonLdByType(html: string, schemaType: string) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return Array.from(doc.querySelectorAll('script[type="application/ld+json"]'))
    .map((el) => JSON.parse(el.textContent ?? '{}') as Record<string, unknown>)
    .find((s) => s['@type'] === schemaType);
}

const flatZoneResponse = {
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
};

describe('CategoryProductPageContent streamed merchant shippingDetails', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    merchantZoneSchemaWarming.resetForTests();
  });

  it('flushes initial PDP shell without blocking TTFB on a 120ms zone lookup and streams Product & ProductGroup OfferShippingDetails', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      let zoneResolved = false;
      mockFetchCachedMerchantZoneSchemaRates.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            setTimeout(() => {
              zoneResolved = true;
              resolve(flatZoneResponse);
            }, 120);
          })
      );

      const singleStream = streamPdpElement(await renderPdp());
      await vi.advanceTimersByTimeAsync(1);
      await singleStream.shellReadyPromise;
      expect(zoneResolved).toBe(false);

      await vi.advanceTimersByTimeAsync(125);
      const singleHtml = await singleStream.fullHtmlPromise;
      expect(zoneResolved).toBe(true);
      expect(singleHtml).toContain('BreadcrumbList');
      expect(parseJsonLdByType(singleHtml, 'Product')).toMatchObject({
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

      mockFetchCachedMerchantZoneSchemaRates.mockResolvedValue(
        flatZoneResponse
      );
      const variantStream = streamPdpElement(
        await renderPdp({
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
        })
      );
      await vi.advanceTimersByTimeAsync(5);
      const variantHtml = await variantStream.fullHtmlPromise;

      const groupSchema = parseJsonLdByType(variantHtml, 'ProductGroup');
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
    } finally {
      vi.useRealTimers();
    }
  });

  it('bounds streamed JSON-LD wait at SYNCHRONOUS_PDP_SCHEMA_SHIPPING_BUDGET_MS (600ms) while detached background zone warming populates the cache for the next request', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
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
              }, 700);
            })
      );

      const firstStream = streamPdpElement(await renderPdp());
      await vi.advanceTimersByTimeAsync(610);
      expect(
        parseJsonLdByType(await firstStream.fullHtmlPromise, 'Product')
      ).toMatchObject({
        '@type': 'Product',
        name: 'Galaxy S24',
        offers: { '@type': 'Offer', price: 850_000 },
      });

      await vi.advanceTimersByTimeAsync(150);
      const secondStream = streamPdpElement(await renderPdp());
      await vi.advanceTimersByTimeAsync(5);
      expect(
        parseJsonLdByType(await secondStream.fullHtmlPromise, 'Product')
      ).toMatchObject({
        '@type': 'Product',
        offers: {
          shippingDetails: {
            '@type': 'OfferShippingDetails',
            shippingRate: { value: 6100, currency: 'NGN' },
          },
        },
      });
    } finally {
      vi.useRealTimers();
    }
  });
});
