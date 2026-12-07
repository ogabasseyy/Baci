import { describe, expect, it } from 'vitest';
import {
  parseBusinessAddress,
  resolveStructuredStoreAddress,
} from './storefront-postal-address';

describe('parseBusinessAddress', () => {
  it('parses street, city, and state from a Nigerian address string', () => {
    expect(
      parseBusinessAddress('2 Olaide Tomori St, Ikeja, Lagos', 'NG')
    ).toEqual({
      street: '2 Olaide Tomori St',
      city: 'Ikeja',
      state: 'Lagos',
      country: 'NG',
    });
  });

  it('extracts postal code and country code when present in the free-form string', () => {
    expect(
      parseBusinessAddress('2 Olaide Tomori St, Ikeja, Lagos 100271, Nigeria')
    ).toEqual({
      street: '2 Olaide Tomori St',
      city: 'Ikeja',
      state: 'Lagos',
      postalCode: '100271',
      country: 'NG',
    });

    expect(parseBusinessAddress('123 Main St, Austin, TX 78701, USA')).toEqual({
      street: '123 Main St',
      city: 'Austin',
      state: 'TX',
      postalCode: '78701',
      country: 'US',
    });
  });

  it('preserves multi-part street addresses with suite or block prefixes', () => {
    expect(
      parseBusinessAddress('Plot 4, Block B, Victoria Island, Lagos', 'NG')
    ).toEqual({
      street: 'Plot 4, Block B',
      city: 'Victoria Island',
      state: 'Lagos',
      country: 'NG',
    });
  });

  it('handles 2-part and 1-part addresses gracefully', () => {
    expect(parseBusinessAddress('12 Allen Avenue, Ikeja', 'NG')).toEqual({
      street: '12 Allen Avenue',
      city: 'Ikeja',
      country: 'NG',
    });
    expect(parseBusinessAddress('Computer Village', 'NG')).toEqual({
      street: 'Computer Village',
      country: 'NG',
    });
  });
});

describe('resolveStructuredStoreAddress', () => {
  it('prefers registered_address over business_address and normalizes country', () => {
    expect(
      resolveStructuredStoreAddress({
        registeredAddress: {
          street: '2 Olaide Tomori St',
          city: 'Ikeja',
          state: 'Lagos',
          postal_code: '100271',
          country: 'Nigeria',
        },
        businessAddress: 'Old Address, Abuja',
        country: 'NG',
      })
    ).toEqual({
      street: '2 Olaide Tomori St',
      city: 'Ikeja',
      state: 'Lagos',
      postalCode: '100271',
      country: 'NG',
    });
  });

  it('falls back to parsing business_address when registered_address is empty', () => {
    expect(
      resolveStructuredStoreAddress({
        registeredAddress: null,
        businessAddress: '2 Olaide Tomori St, Ikeja, Lagos',
        country: 'NG',
      })
    ).toEqual({
      street: '2 Olaide Tomori St',
      city: 'Ikeja',
      state: 'Lagos',
      country: 'NG',
    });
  });

  it('returns undefined when neither address is available', () => {
    expect(
      resolveStructuredStoreAddress({
        registeredAddress: null,
        businessAddress: '   ',
        country: 'NG',
      })
    ).toBeUndefined();
  });
});
