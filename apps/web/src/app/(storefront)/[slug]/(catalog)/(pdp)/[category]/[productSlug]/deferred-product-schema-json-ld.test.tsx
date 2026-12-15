import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CachedMerchant } from '@/lib/cached-data';
import type { Product } from '@/lib/products';
import { buildMerchantTrustProfile } from '@/lib/storefront-trust/build-merchant-trust-profile';
import { buildCategoryProductPageFacts } from './category-product-structured-data';

const mockGetCachedProductSchemaShipping = vi.fn();

vi.mock('@/lib/storefront-product/get-cached-product-schema-shipping', () => ({
  getCachedProductSchemaShipping: (...args: unknown[]) =>
    mockGetCachedProductSchemaShipping(...args),
}));
vi.mock('@/lib/storefront-product/get-cached-product-schema-reviews', () => ({
  getCachedProductSchemaReviews: () => Promise.resolve(undefined),
}));

import { DeferredProductSchemaJsonLd } from './deferred-product-schema-json-ld';

const baseUrl = 'https://ogabassey.com';

const merchant = {
  id: 'merchant-1',
  business_name: 'Ogabassey',
  slug: 'ogabassey',
  country: 'NG',
  logo_url: 'https://ogabassey.com/logo.png',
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

const sampleShippingDetails = {
  '@type': 'OfferShippingDetails' as const,
  shippingRate: {
    '@type': 'MonetaryAmount' as const,
    value: 4900,
    currency: 'NGN',
  },
  shippingDestination: {
    '@type': 'DefinedRegion' as const,
    addressCountry: 'NG',
  },
  deliveryTime: {
    '@type': 'ShippingDeliveryTime' as const,
    handlingTime: {
      '@type': 'QuantitativeValue' as const,
      minValue: 0,
      maxValue: 1,
      unitCode: 'DAY' as const,
    },
    transitTime: {
      '@type': 'QuantitativeValue' as const,
      minValue: 1,
      maxValue: 2,
      unitCode: 'DAY' as const,
    },
  },
};

describe('DeferredProductSchemaJsonLd', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('nests OfferShippingDetails directly inside the single Product Offer JSON-LD', async () => {
    const trustProfile = buildMerchantTrustProfile(merchant, baseUrl);
    const { derivedSpecData, productUrl } = buildCategoryProductPageFacts({
      product,
      merchant,
      baseUrl,
    });
    mockGetCachedProductSchemaShipping.mockResolvedValue(sampleShippingDetails);

    const node = await DeferredProductSchemaJsonLd({
      acceptedPaymentMethods: ['Card'],
      baseUrl,
      currency: 'NGN',
      derivedSpecData,
      merchant,
      product,
      productUrl,
      trustProfile,
    });
    const { container } = render(node);

    expect(mockGetCachedProductSchemaShipping).toHaveBeenCalledWith({
      merchantId: 'merchant-1',
      country: 'NG',
      currency: 'NGN',
      merchantBusinessAddress: '2 Olaide Tomori St, Ikeja, Lagos',
      merchantBusinessName: 'Ogabassey',
      merchantPhone: '+2348146978921',
      merchantRegisteredAddress: {
        street: '2 Olaide Tomori St',
        city: 'Ikeja',
        state: 'Lagos',
        country: 'NG',
      },
      merchantStateCode: 'NG-LA',
      productPrice: 950000,
      minProductPrice: 950000,
      maxProductPrice: 950000,
      weightKg: 0.4,
      trustProfile,
      signal: expect.any(AbortSignal),
    });
    const scripts = container.querySelectorAll(
      'script[type="application/ld+json"]'
    );
    expect(scripts).toHaveLength(1);
    const parsed = JSON.parse(scripts[0]?.textContent ?? '{}') as {
      '@type': string;
      offers: { '@type': string; shippingDetails: { '@type': string } };
    };
    expect(parsed['@type']).toBe('Product');
    expect(parsed.offers['@type']).toBe('Offer');
    expect(parsed.offers.shippingDetails).toMatchObject({
      '@type': 'OfferShippingDetails',
      shippingRate: { value: 4900, currency: 'NGN' },
    });
  });

  it('flushes the PDP shell immediately onShellReady and streams a single combined Product JSON-LD before stream end', async () => {
    const trustProfile = buildMerchantTrustProfile(merchant, baseUrl);
    const { derivedSpecData, productUrl } = buildCategoryProductPageFacts({
      product,
      merchant,
      baseUrl,
    });
    let resolveShipping:
      | ((value: typeof sampleShippingDetails) => void)
      | undefined;
    mockGetCachedProductSchemaShipping.mockImplementation(
      () =>
        new Promise<typeof sampleShippingDetails>((resolve) => {
          resolveShipping = resolve;
        })
    );
    const { Suspense } = await import('react');
    const { renderToPipeableStream } = await import('react-dom/server');
    const { PassThrough } = await import('node:stream');

    const chunks: Buffer[] = [];
    const passThrough = new PassThrough();
    let resolveFirstShell: ((html: string) => void) | undefined;
    const firstShellPromise = new Promise<string>((resolve) => {
      resolveFirstShell = resolve;
    });
    const fullHtmlPromise = new Promise<string>((resolve, reject) => {
      passThrough.on('data', (chunk: Buffer) => {
        chunks.push(chunk);
        const htmlSoFar = Buffer.concat(chunks).toString('utf8');
        if (htmlSoFar.includes('PDP Shell')) {
          resolveFirstShell?.(htmlSoFar);
        }
      });
      passThrough.on('end', () => {
        resolve(Buffer.concat(chunks).toString('utf8'));
      });
      passThrough.on('error', reject);
    });

    const { pipe } = renderToPipeableStream(
      <div>
        <main data-testid="pdp-shell">PDP Shell</main>
        <Suspense fallback={null}>
          <DeferredProductSchemaJsonLd
            acceptedPaymentMethods={[]}
            baseUrl={baseUrl}
            currency="NGN"
            derivedSpecData={derivedSpecData}
            merchant={merchant}
            product={product}
            productUrl={productUrl}
            trustProfile={trustProfile}
          />
        </Suspense>
      </div>,
      {
        onShellReady() {
          pipe(passThrough);
        },
      }
    );

    const firstShellChunk = await firstShellPromise;
    expect(firstShellChunk).toContain('PDP Shell');
    expect(firstShellChunk).not.toContain('OfferShippingDetails');

    resolveShipping?.(sampleShippingDetails);
    const fullHtml = await fullHtmlPromise;
    const doc = new DOMParser().parseFromString(fullHtml, 'text/html');
    const scripts = doc.querySelectorAll('script[type="application/ld+json"]');
    expect(scripts).toHaveLength(1);
    const parsed = JSON.parse(scripts[0]?.textContent ?? '{}') as {
      '@type': string;
      offers: { shippingDetails: { '@type': string } };
    };
    expect(parsed['@type']).toBe('Product');
    expect(parsed.offers.shippingDetails['@type']).toBe('OfferShippingDetails');
  });
  it('still emits valid Product JSON-LD when shipping rate lookup rejects', async () => {
    const trustProfile = buildMerchantTrustProfile(merchant, baseUrl);
    const { derivedSpecData, productUrl } = buildCategoryProductPageFacts({
      product,
      merchant,
      baseUrl,
    });
    mockGetCachedProductSchemaShipping.mockRejectedValue(
      new Error('GIGL timeout')
    );

    const node = await DeferredProductSchemaJsonLd({
      acceptedPaymentMethods: [],
      baseUrl,
      currency: 'NGN',
      derivedSpecData,
      merchant,
      product,
      productUrl,
      trustProfile,
    });
    const { container } = render(node);
    const parsed = JSON.parse(
      container.querySelector('script[type="application/ld+json"]')
        ?.textContent ?? '{}'
    ) as { '@type': string; name: string };
    expect(parsed['@type']).toBe('Product');
    expect(parsed.name).toBe('iPhone 15');
  });
  it('enforces the single 900ms overall deadline and streams fallback Product JSON-LD when multi-wave shipping hangs', async () => {
    vi.useFakeTimers();
    try {
      const trustProfile = buildMerchantTrustProfile(merchant, baseUrl);
      const { derivedSpecData, productUrl } = buildCategoryProductPageFacts({
        product,
        merchant,
        baseUrl,
      });
      mockGetCachedProductSchemaShipping.mockImplementation(
        () => new Promise<never>(() => {})
      );

      const pendingNode = DeferredProductSchemaJsonLd({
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
      const node = await pendingNode;
      const { container } = render(node);
      const script = container.querySelector(
        'script[type="application/ld+json"]'
      );
      const parsed = JSON.parse(script?.textContent ?? '{}') as {
        '@type': string;
        offers: { price: number; shippingDetails?: unknown };
      };
      expect(parsed['@type']).toBe('Product');
      expect(parsed.offers.price).toBe(950000);
      expect(parsed.offers.shippingDetails).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
});
