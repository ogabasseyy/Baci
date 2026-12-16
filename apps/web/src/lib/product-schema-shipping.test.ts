import { describe, expect, it } from 'vitest';
import {
  buildOfferShippingDetails,
  buildOfferShippingDetailsFromRates,
} from './product-schema-shipping';
import type { MerchantTrustProfile } from './storefront-trust/merchant-trust-profile-types';

const profile = {
  socialLinks: {},
  derivedLinks: {},
  shippingPolicy: {
    localRoute: '/shipping',
    regions: ['NG'],
    shippingFeeType: 'free',
    handlingDaysMin: 0,
    handlingDaysMax: 2,
    transitDaysMin: 1,
    transitDaysMax: 7,
  },
} satisfies MerchantTrustProfile;

describe('shipping', () => {
  it('recognizes country names and rejects inverted, negative, or fractional delivery ranges', () => {
    expect(
      buildOfferShippingDetails('Nigeria', 'NGN', {
        ...profile,
        shippingPolicy: { ...profile.shippingPolicy, regions: ['NG'] },
      })
    ).toMatchObject({
      shippingDestination: { addressCountry: 'NG' },
    });
    expect(
      buildOfferShippingDetails('NG', 'NGN', {
        ...profile,
        shippingPolicy: { ...profile.shippingPolicy, regions: ['Nigeria'] },
      })
    ).toBeDefined();
    expect(
      buildOfferShippingDetails('NG', 'NGN', {
        ...profile,
        shippingPolicy: {
          ...profile.shippingPolicy,
          handlingDaysMin: -1,
          handlingDaysMax: 2,
        },
      })
    ).toBeUndefined();
    expect(
      buildOfferShippingDetails('NG', 'NGN', {
        ...profile,
        shippingPolicy: {
          ...profile.shippingPolicy,
          transitDaysMin: 1.5,
          transitDaysMax: 3,
        },
      })
    ).toBeUndefined();
    expect(
      buildOfferShippingDetails('NG', 'NGN', {
        ...profile,
        shippingPolicy: {
          ...profile.shippingPolicy,
          handlingDaysMin: 3,
          handlingDaysMax: 1,
        },
      })
    ).toBeUndefined();
    expect(
      buildOfferShippingDetails('NG', 'NGN', {
        ...profile,
        shippingPolicy: {
          ...profile.shippingPolicy,
          transitDaysMin: 8,
          transitDaysMax: 2,
        },
      })
    ).toBeUndefined();
  });
  it('publishes an explicitly configured free country-wide rate and delivery times', () => {
    expect(buildOfferShippingDetails('NG', ' ngn ', profile)).toMatchObject({
      shippingRate: { value: 0, currency: 'NGN' },
      deliveryTime: { transitTime: { maxValue: 7 } },
    });
    expect(buildOfferShippingDetails('NG', '', profile)).toBeUndefined();
    expect(buildOfferShippingDetails('NG', 'NAIRA', profile)).toBeUndefined();
  });
  it('omits OfferShippingDetails for calculated and flat_rate shipping when no concrete shippingRate exists', () => {
    for (const shippingFeeType of ['calculated', 'flat_rate'] as const) {
      const details = buildOfferShippingDetails('NG', 'NGN', {
        ...profile,
        shippingPolicy: {
          ...profile.shippingPolicy,
          shippingFeeType,
          handlingDaysMin: 0,
          handlingDaysMax: 1,
          transitDaysMin: 1,
          transitDaysMax: 5,
        },
      });

      expect(details).toBeUndefined();
    }
  });

  it('omits unconfigured shipping fee types and restricted regional coverage', () => {
    expect(
      buildOfferShippingDetails('NG', 'NGN', {
        ...profile,
        shippingPolicy: {
          ...profile.shippingPolicy,
          shippingFeeType: undefined,
        },
      })
    ).toBeUndefined();
    expect(
      buildOfferShippingDetails('NG', 'NGN', {
        ...profile,
        shippingPolicy: { ...profile.shippingPolicy, regions: ['Lagos'] },
      })
    ).toBeUndefined();
    expect(buildOfferShippingDetails('NG', 'NGN')).toBeUndefined();
  });

  it('builds single and multi-region OfferShippingDetails for Google-supported regional countries and drops unsupported regional subdivisions', () => {
    const calculatedProfile: MerchantTrustProfile = {
      ...profile,
      shippingPolicy: {
        ...profile.shippingPolicy,
        shippingFeeType: 'calculated',
        handlingDaysMin: 0,
        handlingDaysMax: 1,
        transitDaysMin: 1,
        transitDaysMax: 5,
      },
    };

    const usDetails = buildOfferShippingDetailsFromRates(
      [
        {
          addressCountry: 'US',
          addressRegion: 'CA',
          price: 12,
          currency: 'USD',
          transitDaysMin: 1,
          transitDaysMax: 2,
        },
        {
          addressCountry: 'US',
          addressRegion: 'NY',
          price: 18,
          currency: 'USD',
          transitDaysMin: 2,
          transitDaysMax: 4,
        },
      ],
      calculatedProfile
    );

    expect(Array.isArray(usDetails)).toBe(true);
    expect(usDetails).toEqual([
      expect.objectContaining({
        '@type': 'OfferShippingDetails',
        shippingRate: {
          '@type': 'MonetaryAmount',
          value: 12,
          currency: 'USD',
        },
        shippingDestination: {
          '@type': 'DefinedRegion',
          addressCountry: 'US',
          addressRegion: 'CA',
        },
        deliveryTime: expect.objectContaining({
          handlingTime: expect.objectContaining({ minValue: 0, maxValue: 1 }),
          transitTime: expect.objectContaining({ minValue: 1, maxValue: 2 }),
        }),
      }),
      expect.objectContaining({
        '@type': 'OfferShippingDetails',
        shippingRate: {
          '@type': 'MonetaryAmount',
          value: 18,
          currency: 'USD',
        },
        shippingDestination: {
          '@type': 'DefinedRegion',
          addressCountry: 'US',
          addressRegion: 'NY',
        },
      }),
    ]);

    // Unsupported NG addressRegion entries are dropped while country-level NG is preserved.
    const ngDetails = buildOfferShippingDetailsFromRates(
      [
        {
          addressCountry: 'NG',
          addressRegion: 'LA',
          price: 4500,
          currency: 'NGN',
          transitDaysMin: 1,
          transitDaysMax: 2,
        },
        {
          addressCountry: 'NG',
          price: 8500,
          currency: 'NGN',
          transitDaysMin: 1,
          transitDaysMax: 5,
        },
      ],
      calculatedProfile
    );
    expect(ngDetails).toMatchObject({
      '@type': 'OfferShippingDetails',
      shippingRate: { value: 8500, currency: 'NGN' },
      shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'NG' },
    });
    expect(
      (ngDetails as { shippingDestination?: Record<string, unknown> })
        ?.shippingDestination
    ).not.toHaveProperty('addressRegion');

    expect(
      buildOfferShippingDetailsFromRates(
        [{ addressCountry: 'NG', price: -100, currency: 'NGN' }],
        calculatedProfile
      )
    ).toBeUndefined();

    expect(
      buildOfferShippingDetailsFromRates([
        { addressCountry: 'NG', price: 4500, currency: 'NGN' },
      ])
    ).toBeUndefined();

    const upperBoundNgDetails = buildOfferShippingDetailsFromRates(
      [
        {
          addressCountry: 'NG',
          price: 21_200,
          rateType: 'upper_bound',
          currency: 'NGN',
          transitDaysMin: 1,
          transitDaysMax: 5,
        },
      ],
      calculatedProfile
    );
    expect(upperBoundNgDetails).toEqual(
      expect.objectContaining({
        '@type': 'OfferShippingDetails',
        shippingRate: {
          '@type': 'MonetaryAmount',
          maxValue: 21_200,
          currency: 'NGN',
        },
        shippingDestination: {
          '@type': 'DefinedRegion',
          addressCountry: 'NG',
        },
      })
    );
    expect(
      (upperBoundNgDetails as { shippingRate?: Record<string, unknown> })
        ?.shippingRate
    ).not.toHaveProperty('value');

    const zeroRateDetails = buildOfferShippingDetailsFromRates(
      [
        {
          addressCountry: 'NG',
          price: 0,
          rateType: 'upper_bound',
          currency: 'NGN',
          transitDaysMin: 1,
          transitDaysMax: 3,
        },
      ],
      calculatedProfile
    );
    expect(zeroRateDetails).toMatchObject({
      shippingRate: { '@type': 'MonetaryAmount', value: 0, currency: 'NGN' },
    });
  });
});
