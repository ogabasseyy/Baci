import { describe, expect, it } from 'vitest';
import {
  buildLocalBusinessPostalAddress,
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

  it('does not mislabel city/state-only free-form addresses as streetAddress when a country is extracted', () => {
    expect(parseBusinessAddress('Lagos, Nigeria')).toEqual({
      city: 'Lagos',
      country: 'NG',
    });
    expect(parseBusinessAddress('Victoria Island, Lagos, Nigeria')).toEqual({
      city: 'Victoria Island',
      state: 'Lagos',
      country: 'NG',
    });
  });

  it('disambiguates subnational state abbreviations before extracting a country code', () => {
    expect(parseBusinessAddress('123 Main St, Los Angeles, CA', 'US')).toEqual({
      street: '123 Main St',
      city: 'Los Angeles',
      state: 'CA',
      country: 'US',
    });
    expect(parseBusinessAddress('100 Market St, Wilmington, DE', 'US')).toEqual(
      {
        street: '100 Market St',
        city: 'Wilmington',
        state: 'DE',
        country: 'US',
      }
    );
    expect(
      parseBusinessAddress('45 King William St, Adelaide, SA', 'AU')
    ).toEqual({
      street: '45 King William St',
      city: 'Adelaide',
      state: 'SA',
      country: 'AU',
    });
    expect(
      parseBusinessAddress('123 Main St, Los Angeles, CA, US', 'US')
    ).toEqual({
      street: '123 Main St',
      city: 'Los Angeles',
      state: 'CA',
      country: 'US',
    });
    expect(parseBusinessAddress('100 Queen St, Toronto, ON, CA', 'CA')).toEqual(
      {
        street: '100 Queen St',
        city: 'Toronto',
        state: 'ON',
        country: 'CA',
      }
    );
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

describe('buildLocalBusinessPostalAddress', () => {
  it('parses street-only free-form addresses and normalizes country codes', () => {
    expect(
      buildLocalBusinessPostalAddress({
        address: {
          street: '2 Olaide Tomori St, Ikeja, Lagos, Nigeria',
        },
      })
    ).toEqual({
      '@type': 'PostalAddress',
      streetAddress: '2 Olaide Tomori St',
      addressLocality: 'Ikeja',
      addressRegion: 'Lagos',
      addressCountry: 'NG',
    });
  });

  it('falls back to trust profile registered/business addresses when direct address is absent', () => {
    expect(
      buildLocalBusinessPostalAddress({
        registeredAddress: {
          street: '10 Admiralty Way',
          city: 'Lekki',
          state: 'Lagos',
          postal_code: '105102',
          country: 'Nigeria',
        },
      })
    ).toEqual({
      '@type': 'PostalAddress',
      streetAddress: '10 Admiralty Way',
      addressLocality: 'Lekki',
      addressRegion: 'Lagos',
      postalCode: '105102',
      addressCountry: 'NG',
    });
  });

  it('returns undefined when no address source is provided', () => {
    expect(buildLocalBusinessPostalAddress({})).toBeUndefined();
  });

  it('preserves raw ampersands and apostrophes for JSON-LD serialization without HTML-entity corruption', () => {
    expect(
      buildLocalBusinessPostalAddress({
        address: {
          street: "Plot 12 A & B Close, O'Connor Layout, Ikeja, Lagos, Nigeria",
        },
      })
    ).toEqual({
      '@type': 'PostalAddress',
      streetAddress: "Plot 12 A & B Close, O'Connor Layout",
      addressLocality: 'Ikeja',
      addressRegion: 'Lagos',
      addressCountry: 'NG',
    });
  });

  it('uses merchant country fallback for non-NG merchants and omits addressCountry when unknown', () => {
    expect(
      buildLocalBusinessPostalAddress({
        address: { street: '14 Oxford Street, Osu, Accra' },
        country: 'Ghana',
      })
    ).toEqual({
      '@type': 'PostalAddress',
      streetAddress: '14 Oxford Street',
      addressLocality: 'Osu',
      addressRegion: 'Accra',
      addressCountry: 'GH',
    });

    expect(
      buildLocalBusinessPostalAddress({
        address: { street: '221B Baker St', city: 'London' },
        country: 'GB',
      })
    ).toEqual({
      '@type': 'PostalAddress',
      streetAddress: '221B Baker St',
      addressLocality: 'London',
      addressCountry: 'GB',
    });

    expect(
      buildLocalBusinessPostalAddress({
        address: { street: '350 5th Ave, New York, NY 10118' },
        country: 'US',
      })
    ).toEqual({
      '@type': 'PostalAddress',
      streetAddress: '350 5th Ave',
      addressLocality: 'New York',
      addressRegion: 'NY',
      postalCode: '10118',
      addressCountry: 'US',
    });

    expect(
      buildLocalBusinessPostalAddress({
        address: { street: '10 Main Road', city: 'Central' },
      })
    ).toEqual({
      '@type': 'PostalAddress',
      streetAddress: '10 Main Road',
      addressLocality: 'Central',
    });
  });
});
