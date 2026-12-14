import { describe, expect, it } from 'vitest';
import { resolveProductSchemaOfferPolicies } from './resolve-product-schema-offer-policies';
import type { MerchantTrustProfile } from './storefront-trust/merchant-trust-profile-types';

const trustProfile: MerchantTrustProfile = {
  socialLinks: {},
  derivedLinks: {},
  shippingPolicy: {
    localRoute: '/shipping',
    regions: ['NG'],
    shippingFeeType: 'free',
    handlingDaysMin: 0,
    handlingDaysMax: 1,
    transitDaysMin: 1,
    transitDaysMax: 3,
  },
  returnPolicy: {
    localRoute: '/returns',
    summary: '7-day returns',
    windowDays: 7,
    returnMethod: 'mail',
    returnFees: 'free',
  },
};

describe('resolveProductSchemaOfferPolicies', () => {
  it('prefers explicit pre-resolved shippingDetails and falls back to trustProfile free-shipping policy', () => {
    const explicit = {
      '@type': 'OfferShippingDetails' as const,
      shippingRate: {
        '@type': 'MonetaryAmount' as const,
        value: 5500,
        currency: 'NGN',
      },
      shippingDestination: {
        '@type': 'DefinedRegion' as const,
        addressCountry: 'NG',
      },
    };

    const withExplicit = resolveProductSchemaOfferPolicies({
      country: 'NG',
      currency: 'NGN',
      shippingDetails: explicit,
      trustProfile,
    });
    expect(withExplicit.shippingDetails).toBe(explicit);
    expect(withExplicit.hasMerchantReturnPolicy).toMatchObject({
      '@type': 'MerchantReturnPolicy',
      applicableCountry: 'NG',
    });

    const withFallback = resolveProductSchemaOfferPolicies({
      country: 'NG',
      currency: 'NGN',
      trustProfile,
    });
    expect(withFallback.shippingDetails).toMatchObject({
      '@type': 'OfferShippingDetails',
      shippingRate: { value: 0, currency: 'NGN' },
    });
  });
});
