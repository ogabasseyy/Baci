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

import { DeferredProductSchemaJsonLd } from './deferred-product-schema-json-ld';

const baseUrl = 'https://ogabassey.com';

const merchant = {
  id: 'merchant-1',
  business_name: 'Ogabassey',
  slug: 'ogabassey',
  country: 'NG',
  business_address: '2 Olaide Tomori St, Ikeja, Lagos',
  registered_address: {
    street: '2 Olaide Tomori St',
    city: 'Ikeja',
    state: 'Lagos',
    country: 'NG',
  },
  state_code: 'NG-LA',
} as CachedMerchant & { state_code?: string };

describe('DeferredProductSchemaJsonLd emitted variant price bounds', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('includes restricted Wi-Fi-only variant prices emitted in ProductGroup.hasVariant so non-uniform GIGL shipping claims are suppressed', async () => {
    const cellularProductWithRestrictedVariant = {
      id: 'prod-cellular-1',
      name: 'iPhone 15 Pro',
      slug: 'iphone-15-pro',
      description: '5G SIM + eSIM smartphone',
      status: 'active',
      price: 1_200_000,
      manage_stock: false,
      stock: 0,
      image: 'https://ogabassey.com/iphone-15-pro.jpg',
      imageLarge: 'https://ogabassey.com/iphone-15-pro.jpg',
      imageHint: '',
      brand: 'Apple',
      gtin: '',
      mpn: '',
      category: 'Smartphones',
      category_slug: 'smartphones',
      weight_value: 400,
      weight_unit: 'g',
      has_variants: true,
      variants: [
        {
          id: 'var-sim',
          merchant_id: 'merchant-1',
          product_id: 'prod-cellular-1',
          price_override: 1_200_000,
          stock_quantity: 5,
          attributes: { storage: '256GB', connectivity: 'Physical SIM' },
        },
        {
          id: 'var-wifi-only',
          merchant_id: 'merchant-1',
          product_id: 'prod-cellular-1',
          price_override: 950_000,
          stock_quantity: 3,
          attributes: { storage: '256GB', connectivity: 'WiFi Only' },
        },
      ],
    } as unknown as Product;

    const trustProfile = buildMerchantTrustProfile(merchant, baseUrl);
    const { derivedSpecData, productUrl } = buildCategoryProductPageFacts({
      product: cellularProductWithRestrictedVariant,
      merchant,
      baseUrl,
    });
    mockGetCachedProductSchemaShipping.mockImplementation(
      async (input: {
        minProductPrice?: number | null;
        maxProductPrice?: number | null;
      }) =>
        input.minProductPrice !== input.maxProductPrice
          ? undefined
          : {
              '@type': 'OfferShippingDetails',
              shippingRate: {
                '@type': 'MonetaryAmount',
                value: 6500,
                currency: 'NGN',
              },
              shippingDestination: {
                '@type': 'DefinedRegion',
                addressCountry: 'NG',
              },
            }
    );

    const node = await DeferredProductSchemaJsonLd({
      acceptedPaymentMethods: ['Card'],
      baseUrl,
      currency: 'NGN',
      derivedSpecData,
      merchant,
      product: cellularProductWithRestrictedVariant,
      productUrl,
      trustProfile,
    });
    const { container } = render(node);

    expect(mockGetCachedProductSchemaShipping).toHaveBeenCalledWith(
      expect.objectContaining({
        minProductPrice: 950_000,
        maxProductPrice: 1_200_000,
      })
    );
    const script = container.querySelector(
      'script[type="application/ld+json"]'
    );
    expect(script?.textContent ?? '').not.toContain('OfferShippingDetails');
  });
});
