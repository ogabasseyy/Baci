import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { JsonLd } from '@/components/seo/json-ld';
import type { CachedMerchant } from '@/lib/cached-data';
import type { Product } from '@/lib/products';
import { buildMerchantTrustProfile } from '@/lib/storefront-trust/build-merchant-trust-profile';
import { buildCategoryProductStructuredData } from './category-product-structured-data';

const mockGetCachedProductSchemaShipping = vi.fn();

vi.mock('@/lib/storefront-product/get-cached-product-schema-shipping', () => ({
  getCachedProductSchemaShipping: (...args: unknown[]) =>
    mockGetCachedProductSchemaShipping(...args),
}));

import { DeferredProductSchemaJsonLd } from './deferred-product-schema-json-ld';

const merchant = {
  id: 'merchant-1',
  business_name: 'Ogabassey',
  slug: 'ogabassey',
  country: 'NG',
  logo_url: 'https://ogabassey.com/logo.png',
  business_address: '2 Olaide Tomori St, Ikeja, Lagos',
  phone: '+2348146978921',
} as CachedMerchant;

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

describe('DeferredProductSchemaJsonLd', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('passes checkout business_address origin and converted kg weight and emits @id-merged OfferShippingDetails patch', async () => {
    const trustProfile = buildMerchantTrustProfile(
      merchant,
      'https://ogabassey.com'
    );
    const { offerIds, productUrl } = buildCategoryProductStructuredData({
      product,
      merchant,
      baseUrl: 'https://ogabassey.com',
      currency: 'NGN',
      trustProfile,
      acceptedPaymentMethods: [],
    });
    mockGetCachedProductSchemaShipping.mockResolvedValue({
      '@type': 'OfferShippingDetails',
      shippingRate: {
        '@type': 'MonetaryAmount',
        value: 4900,
        currency: 'NGN',
      },
      shippingDestination: {
        '@type': 'DefinedRegion',
        addressCountry: 'NG',
      },
      deliveryTime: {
        '@type': 'ShippingDeliveryTime',
        handlingTime: {
          '@type': 'QuantitativeValue',
          minValue: 0,
          maxValue: 1,
          unitCode: 'DAY',
        },
        transitTime: {
          '@type': 'QuantitativeValue',
          minValue: 1,
          maxValue: 2,
          unitCode: 'DAY',
        },
      },
    });

    const node = await DeferredProductSchemaJsonLd({
      currency: 'NGN',
      merchant,
      offerIds,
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
      productPrice: 950000,
      minProductPrice: 950000,
      maxProductPrice: 950000,
      weightKg: 0.4,
      trustProfile,
    });
    const script = container.querySelector(
      'script[type="application/ld+json"]'
    );
    expect(script?.textContent).toContain(
      '"@id":"https://ogabassey.com/smartphones/iphone-15#offer"'
    );
    expect(script?.textContent).toContain('"@type":"OfferShippingDetails"');
  });

  it('emits full Product JSON-LD synchronously in the initial SSR shell without waiting on deferred shipping enrichment', async () => {
    const trustProfile = buildMerchantTrustProfile(
      merchant,
      'https://ogabassey.com'
    );
    const { productSchema, offerIds, productUrl } =
      buildCategoryProductStructuredData({
        product,
        merchant,
        baseUrl: 'https://ogabassey.com',
        currency: 'NGN',
        trustProfile,
        acceptedPaymentMethods: [],
      });
    let resolveShipping: ((value: undefined) => void) | undefined;
    mockGetCachedProductSchemaShipping.mockImplementation(
      () =>
        new Promise<undefined>((resolve) => {
          resolveShipping = resolve;
        })
    );
    const { Suspense } = await import('react');
    const { renderToPipeableStream } = await import('react-dom/server');
    const { PassThrough } = await import('node:stream');

    const firstShellChunk = await new Promise<string>((resolve, reject) => {
      const chunks: Buffer[] = [];
      const passThrough = new PassThrough();
      passThrough.on('data', (chunk: Buffer) => {
        chunks.push(chunk);
        const htmlSoFar = Buffer.concat(chunks).toString('utf8');
        if (htmlSoFar.includes('PDP Shell')) {
          resolve(htmlSoFar);
        }
      });
      passThrough.on('error', reject);
      const { pipe } = renderToPipeableStream(
        <div>
          <JsonLd data={productSchema} />
          <main data-testid="pdp-shell">PDP Shell</main>
          <Suspense fallback={null}>
            <DeferredProductSchemaJsonLd
              currency="NGN"
              merchant={merchant}
              offerIds={offerIds}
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
          onError: reject,
        }
      );
    });

    expect(firstShellChunk).toContain('PDP Shell');
    expect(firstShellChunk).toContain('"@type":"Product"');
    expect(firstShellChunk).toContain(
      '"@id":"https://ogabassey.com/smartphones/iphone-15#offer"'
    );
    resolveShipping?.(undefined);
  });
});
