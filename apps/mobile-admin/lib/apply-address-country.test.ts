import { describe, expect, it } from 'vitest';
import { applyAddressCountry } from './apply-address-country';

const picked = {
  address: '12 Allen',
  city: 'Ikeja',
  state: 'Lagos',
  postalCode: '100001',
  latitude: 6.6,
  longitude: 3.35,
};

describe('applyAddressCountry', () => {
  it('updates country metadata and clears stale coordinates when selecting a country manually', () => {
    const next = applyAddressCountry(picked, {
      code: 'gb',
      name: ' United Kingdom ',
    });
    expect(next).toEqual({
      address: '12 Allen',
      city: 'Ikeja',
      state: 'Lagos',
      country: 'United Kingdom',
      countryCode: 'GB',
    });

    const nigeria = applyAddressCountry(next, { code: 'NG', name: 'Nigeria' });
    expect(nigeria).toEqual({
      address: '12 Allen',
      city: 'Ikeja',
      state: 'Lagos',
      country: 'Nigeria',
      countryCode: 'NG',
    });

    const withoutCode = applyAddressCountry(next, { name: 'Ghana' });
    expect(withoutCode).toEqual({
      address: '12 Allen',
      city: 'Ikeja',
      state: 'Lagos',
      country: 'Ghana',
    });

    expect(applyAddressCountry(nigeria, { code: 'ng', name: 'nigeria' })).toBe(
      nigeria
    );
  });
});
