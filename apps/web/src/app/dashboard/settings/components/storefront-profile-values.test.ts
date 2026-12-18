import { describe, expect, it } from 'vitest';
import type { CachedMerchant } from '@/lib/cached-data';
import {
  getStorefrontProfileValues,
  isRegisteredAddressChanged,
  isStorefrontProfileValueChanged,
} from './storefront-profile-values';

const merchant = {
  business_name: 'Merchant A',
  country: 'GH',
  phone: '+2348031234567',
  registered_address: {
    street: '10 Ring Road',
    city: 'Accra',
    state: 'Greater Accra',
    postal_code: 'GA-100',
    country: 'Ghana',
  },
  site_description: 'Useful goods.',
  site_tagline: 'Fast delivery nationwide',
  site_title: 'Merchant A — Quality Goods',
  social_media: { twitter: '@merchanta' },
  support_email: 'support@example.com',
  support_phone: '+2348000000000',
} as CachedMerchant;

describe('getStorefrontProfileValues', () => {
  it('loads the current business phone, SEO metadata, twitter handle, and registered address', () => {
    expect(getStorefrontProfileValues(merchant)).toEqual({
      business_name: 'Merchant A',
      country: 'GH',
      phone: '+2348031234567',
      registered_address: {
        street: '10 Ring Road',
        city: 'Accra',
        state: 'Greater Accra',
        postal_code: 'GA-100',
        country: 'Ghana',
      },
      site_description: 'Useful goods.',
      site_tagline: 'Fast delivery nationwide',
      site_title: 'Merchant A — Quality Goods',
      social_media_twitter: '@merchanta',
      support_email: 'support@example.com',
      support_phone: '+2348000000000',
    });
  });

  it('turns missing values into blanks and defaults the country to NG', () => {
    const blank = {
      ...merchant,
      business_name: '',
      country: undefined,
      phone: null,
      registered_address: null,
      site_description: '',
      site_tagline: '',
      site_title: '',
      social_media: undefined,
      support_email: null,
      support_phone: undefined,
    } as unknown as CachedMerchant;

    expect(getStorefrontProfileValues(blank)).toEqual({
      business_name: '',
      country: 'NG',
      phone: '',
      registered_address: {
        street: '',
        city: '',
        state: '',
        postal_code: '',
        country: '',
      },
      site_description: '',
      site_tagline: '',
      site_title: '',
      social_media_twitter: '',
      support_email: '',
      support_phone: '',
    });
  });
});

describe('isStorefrontProfileValueChanged', () => {
  it('treats a value equal to its baseline as unchanged', () => {
    expect(isStorefrontProfileValueChanged('+23415781', '+23415781')).toBe(
      false
    );
  });

  it('treats a blank value against a missing baseline as unchanged', () => {
    expect(isStorefrontProfileValueChanged('', null)).toBe(false);
    expect(isStorefrontProfileValueChanged('', undefined)).toBe(false);
  });

  it('never treats a field the submission did not carry as changed', () => {
    expect(isStorefrontProfileValueChanged(undefined, '+2348031234567')).toBe(
      false
    );
  });

  it('treats an edited or cleared value as changed', () => {
    expect(isStorefrontProfileValueChanged('+2341578', '+23415781')).toBe(true);
    expect(isStorefrontProfileValueChanged('', '+23415781')).toBe(true);
  });
});

describe('isRegisteredAddressChanged', () => {
  const baseAddress = {
    street: '2 Olaide Tomori St',
    city: 'Ikeja',
    state: 'Lagos',
    postal_code: '100271',
    country: 'Nigeria',
  };

  it('returns false when omitted or identical to baseline', () => {
    expect(isRegisteredAddressChanged(undefined, baseAddress)).toBe(false);
    expect(isRegisteredAddressChanged({ ...baseAddress }, baseAddress)).toBe(
      false
    );
  });

  it('returns true when any address component changes', () => {
    expect(
      isRegisteredAddressChanged({ ...baseAddress, city: 'Lekki' }, baseAddress)
    ).toBe(true);
  });
});
