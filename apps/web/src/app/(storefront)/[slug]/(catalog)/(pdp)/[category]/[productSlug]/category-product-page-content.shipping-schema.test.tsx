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
import { DeferredProductSchemaJsonLd } from './deferred-product-schema-json-ld';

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

  it('hands the in-flight ~500ms merchant-zone precheck promise to DeferredProductSchemaJsonLd without duplicate calls and preserves OfferShippingDetails', async () => {
    mockFetchCachedMerchantZoneSchemaRates.mockImplementation(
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
            500
          );
        })
    );

    const pageStart = Date.now();
    const pageNode = await CategoryProductPageContent({
      slug: 'ogabassey.com',
      searchParams: Promise.resolve({}),
      productResultPromise: Promise.resolve({
        merchant,
        product: baseProduct,
        categoryMismatch: false,
        needsValuesRedirect: false,
      }),
    });
    const pageElapsedMs = Date.now() - pageStart;
    // Page shell must flush via fast precheck deferral rather than blocking 500ms
    expect(pageElapsedMs).toBeLessThan(280);

    // Find the deferred schema element inside <Suspense> and resolve it
    const children = (pageNode as unknown as { props: { children: unknown[] } })
      .props.children;
    const suspenseEl = children.find(
      (child) =>
        child !== null &&
        typeof child === 'object' &&
        'props' in child &&
        Boolean(
          (child as { props?: { children?: { type?: unknown } } }).props
            ?.children
        ) &&
        (child as { props: { children: { type: unknown } } }).props.children
          .type === DeferredProductSchemaJsonLd
    ) as
      | {
          props: {
            children: {
              props: Parameters<typeof DeferredProductSchemaJsonLd>[0];
            };
          };
        }
      | undefined;

    if (!suspenseEl) {
      throw new Error('Expected DeferredProductSchemaJsonLd Suspense wrapper');
    }
    const deferredJsonLdNode = await DeferredProductSchemaJsonLd(
      suspenseEl.props.children.props
    );
    expect(mockFetchCachedMerchantZoneSchemaRates).toHaveBeenCalledTimes(1);
    const deferredRender = render(deferredJsonLdNode);
    const scriptEl = deferredRender.container.querySelector(
      'script[type="application/ld+json"]'
    );
    const parsed = JSON.parse(scriptEl?.textContent ?? '{}') as Record<
      string,
      unknown
    >;
    expect(parsed).toMatchObject({
      '@type': 'Product',
      offers: {
        '@type': 'Offer',
        shippingDetails: {
          '@type': 'OfferShippingDetails',
          shippingRate: { value: 5200, currency: 'NGN' },
          shippingDestination: { addressCountry: 'NG' },
        },
      },
    });
    deferredRender.unmount();
  });
});
