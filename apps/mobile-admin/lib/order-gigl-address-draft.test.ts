import { describe, expect, it } from 'vitest';
import {
  applyAddressField,
  applySelectedPlace,
} from './order-gigl-address-draft';

const picked = {
  address: '12 Allen',
  city: 'Ikeja',
  state: 'Lagos',
  latitude: 6.6,
  longitude: 3.35,
};

describe('order-gigl-address-draft', () => {
  it('requires fresh locality when the street destination changes by hand', () => {
    const next = applyAddressField(picked, 'address', '12 Allen Ave');
    expect(next).toEqual({
      address: '12 Allen Ave',
      city: '',
      state: '',
    });
  });

  it('preserves locality and pin for formatting-only street edits', () => {
    expect(applyAddressField(picked, 'address', '12 Allen,')).toEqual({
      ...picked,
      address: '12 Allen,',
    });
  });

  it('clears locality and pin when house-number tokens change', () => {
    const next = applyAddressField(
      { ...picked, address: '12-14 Marina' },
      'address',
      '1214 Marina'
    );
    expect(next).toEqual({ address: '1214 Marina', city: '', state: '' });
  });

  it('clears the pin when city or state is edited by hand', () => {
    expect(applyAddressField(picked, 'city', 'Abuja').latitude).toBeUndefined();
    expect('latitude' in applyAddressField(picked, 'state', 'Ogun')).toBe(
      false
    );
  });

  it('keeps the pin when the phone is edited', () => {
    expect(applyAddressField(picked, 'phone', '08012345678').latitude).toBe(
      6.6
    );
  });

  it('updates postalCode without clearing locality or country metadata', () => {
    const next = applyAddressField(
      {
        ...picked,
        country: 'United Kingdom',
        countryCode: 'GB',
      },
      'postalCode',
      'SW1A 2AA'
    );
    expect(next).toMatchObject({
      address: '12 Allen',
      city: 'Ikeja',
      state: 'Lagos',
      country: 'United Kingdom',
      countryCode: 'GB',
      postalCode: 'SW1A 2AA',
    });
  });

  it('replaces stale city, state and pin while preserving draft country when a place omits it', () => {
    const next = applySelectedPlace(
      { ...picked, country: 'United Kingdom', countryCode: 'GB' },
      {
        address: 'Somewhere',
        city: '',
        state: '',
      }
    );
    expect(next).toEqual({
      address: 'Somewhere',
      city: '',
      state: '',
      country: 'United Kingdom',
      countryCode: 'GB',
    });
    expect('latitude' in next).toBe(false);
  });

  it('replaces draft country metadata when the selected place provides its own', () => {
    const next = applySelectedPlace(
      { ...picked, country: 'United Kingdom', countryCode: 'GB' },
      {
        address: '12 Allen',
        city: 'Ikeja',
        state: 'Lagos',
        country: 'Nigeria',
        countryCode: 'ng',
      }
    );
    expect(next).toMatchObject({
      country: 'Nigeria',
      countryCode: 'NG',
    });

    const foreign = applySelectedPlace(
      { ...picked, country: 'Nigeria', countryCode: 'NG' },
      {
        address: '10 High St',
        city: 'Accra',
        state: 'Greater Accra',
        countryCode: 'GH',
      }
    );
    expect(foreign).toMatchObject({ countryCode: 'GH' });
    expect('country' in foreign).toBe(false);

    const cleared = applySelectedPlace(
      { ...picked, country: 'United Kingdom', countryCode: 'GB' },
      {
        address: '5 Broad Street',
        city: '',
        state: '',
        country: undefined,
        countryCode: undefined,
      }
    );
    expect('country' in cleared).toBe(false);
    expect('countryCode' in cleared).toBe(false);
  });

  it('uses the phone attached to a saved place and preserves the draft phone otherwise', () => {
    const draft = { ...picked, phone: '08010000000' };
    expect(
      applySelectedPlace(draft, { ...picked, phone: '08020000000' }).phone
    ).toBe('08020000000');
    expect(applySelectedPlace(draft, picked).phone).toBe(draft.phone);
  });

  it('drops an out-of-range or non-finite pin from a selected place', () => {
    const base = { address: 'X', city: 'A', state: 'B' };
    expect(
      'latitude' in
        applySelectedPlace({}, { ...base, latitude: 91, longitude: 3 })
    ).toBe(false);
    expect(
      'latitude' in
        applySelectedPlace({}, { ...base, latitude: Number.NaN, longitude: 3 })
    ).toBe(false);
  });

  it('forwards postalCode from a selected place and clears stale postalCode on manual edits', () => {
    const intl = applySelectedPlace(
      { ...picked, postalCode: '100001' },
      {
        address: '100 King Street West',
        city: 'Toronto',
        state: 'Ontario',
        country: 'Canada',
        countryCode: 'CA',
        postalCode: ' M5X 1A9 ',
      }
    );
    expect(intl.postalCode).toBe('M5X 1A9');

    expect(
      'postalCode' in
        applySelectedPlace(intl, {
          address: 'Next',
          city: 'Toronto',
          state: 'Ontario',
        })
    ).toBe(false);
    expect('postalCode' in applyAddressField(intl, 'city', 'Ottawa')).toBe(
      false
    );
  });
});
