import { describe, expect, it } from 'vitest';
import { planOrderGiglAddressSave } from './order-gigl-address-save-plan';

const receiver = {
  address: '1 Allen Avenue',
  city: 'Ikeja',
  phone: '08012345678',
  state: 'Lagos',
};

const storedAddress = {
  address: '1 Allen Avenue',
  city: 'Ikeja',
  country: 'Nigeria',
  name: 'Ada',
  phone: '08012345678',
  postalCode: '100001',
  state: 'Lagos',
};

describe('planOrderGiglAddressSave postal code and country transitions', () => {
  it('clears stale postalCode and postal_code when replacing the destination via a pinned place', () => {
    expect(
      planOrderGiglAddressSave(
        {
          customer_name: 'Ada',
          shipping_address: {
            ...storedAddress,
            postalCode: 'SW1A 2AA',
            postal_code: 'SW1A 2AA',
            country: 'United Kingdom',
            countryCode: 'GB',
            city: 'London',
            state: 'Greater London',
            latitude: 51.5,
            longitude: -0.12,
          },
        },
        {
          ...receiver,
          address: '100 King Street West',
          city: 'Toronto',
          state: 'Ontario',
          country: 'Canada',
          countryCode: 'CA',
          latitude: 43.6487,
          longitude: -79.3854,
        }
      )
    ).toEqual({
      kind: 'save',
      shippingAddress: {
        address: '100 King Street West',
        city: 'Toronto',
        country: 'Canada',
        countryCode: 'CA',
        latitude: 43.6487,
        longitude: -79.3854,
        name: 'Ada',
        phone: '08012345678',
        state: 'Ontario',
      },
    });
  });

  it('clears stale postal codes and coordinates on a manual country-only change', () => {
    expect(
      planOrderGiglAddressSave(
        {
          customer_name: 'Ada',
          shipping_address: {
            address: '10 Main St',
            city: 'London',
            state: 'Greater London',
            country: 'United Kingdom',
            countryCode: 'GB',
            postalCode: 'SW1A 2AA',
            postal_code: 'SW1A 2AA',
            latitude: 51.5,
            longitude: -0.12,
            name: 'Ada',
            phone: '08012345678',
          },
        },
        {
          address: '10 Main St',
          city: 'London',
          state: 'Greater London',
          country: 'Canada',
          countryCode: 'CA',
          phone: '08012345678',
        }
      )
    ).toEqual({
      kind: 'save',
      shippingAddress: {
        address: '10 Main St',
        city: 'London',
        state: 'Greater London',
        country: 'Canada',
        countryCode: 'CA',
        name: 'Ada',
        phone: '08012345678',
      },
    });
  });

  it('clears stale London postal code and pin when selecting Nigeria on an unclassified stored address', () => {
    expect(
      planOrderGiglAddressSave(
        {
          customer_name: 'Ada',
          shipping_address: {
            address: '10 Downing St',
            city: 'London',
            state: 'Greater London',
            postalCode: 'SW1A 2AA',
            postal_code: 'SW1A 2AA',
            latitude: 51.5,
            longitude: -0.12,
            name: 'Ada',
            phone: '08012345678',
          },
        },
        {
          address: '10 Downing St',
          city: 'London',
          state: 'Greater London',
          country: 'Nigeria',
          countryCode: 'NG',
          phone: '08012345678',
        }
      )
    ).toEqual({
      kind: 'save',
      shippingAddress: {
        address: '10 Downing St',
        city: 'London',
        state: 'Greater London',
        country: 'Nigeria',
        countryCode: 'NG',
        name: 'Ada',
        phone: '08012345678',
      },
    });
  });

  it('prefers street over address_line1 when confirming an unchanged stored destination', () => {
    expect(
      planOrderGiglAddressSave(
        {
          shipping_address: {
            street: '1 Allen Avenue',
            address_line1: '2 Broad Street',
            city: 'Ikeja',
            state: 'Lagos',
            country: 'Nigeria',
            name: 'Ada',
            phone: '08012345678',
            postalCode: '100001',
          },
        },
        receiver
      )
    ).toEqual({
      kind: 'save',
      shippingAddress: {
        address: '1 Allen Avenue',
        street: '1 Allen Avenue',
        address_line1: '2 Broad Street',
        city: 'Ikeja',
        state: 'Lagos',
        country: 'Nigeria',
        name: 'Ada',
        phone: '08012345678',
        postalCode: '100001',
      },
    });
  });

  it('preserves postalCode when selecting Nigeria on a countryless Nigerian-state address', () => {
    expect(
      planOrderGiglAddressSave(
        {
          shipping_address: {
            address: '1 Allen Avenue',
            city: 'Ikeja',
            state: 'Lagos',
            name: 'Ada',
            phone: '08012345678',
            postalCode: '100001',
          },
        },
        {
          ...receiver,
          country: 'Nigeria',
          countryCode: 'NG',
        }
      )
    ).toEqual({
      kind: 'save',
      shippingAddress: {
        address: '1 Allen Avenue',
        city: 'Ikeja',
        state: 'Lagos',
        country: 'Nigeria',
        countryCode: 'NG',
        name: 'Ada',
        phone: '08012345678',
        postalCode: '100001',
      },
    });
  });

  it('saves incoming postalCode from a selected international place and drops postal_code', () => {
    expect(
      planOrderGiglAddressSave(
        {
          customer_name: 'Ada',
          shipping_address: {
            ...storedAddress,
            postalCode: '100001',
            postal_code: '100001',
          },
        },
        {
          ...receiver,
          address: '100 King Street West',
          city: 'Toronto',
          state: 'Ontario',
          country: 'Canada',
          countryCode: 'CA',
          postalCode: 'M5X 1A9',
          latitude: 43.65,
          longitude: -79.38,
        }
      )
    ).toEqual({
      kind: 'save',
      shippingAddress: {
        address: '100 King Street West',
        city: 'Toronto',
        country: 'Canada',
        countryCode: 'CA',
        latitude: 43.65,
        longitude: -79.38,
        name: 'Ada',
        phone: '08012345678',
        postalCode: 'M5X 1A9',
        state: 'Ontario',
      },
    });
  });

  it('saves a newly supplied postalCode on an address that lacked one', () => {
    expect(
      planOrderGiglAddressSave(
        {
          customer_name: 'Ada',
          shipping_address: {
            address: '10 Downing St',
            city: 'London',
            state: 'England',
            country: 'United Kingdom',
            countryCode: 'GB',
            name: 'Ada',
            phone: '08012345678',
          },
        },
        {
          address: '10 Downing St',
          city: 'London',
          state: 'England',
          country: 'United Kingdom',
          countryCode: 'GB',
          postalCode: 'SW1A 2AA',
          phone: '08012345678',
        }
      )
    ).toEqual({
      kind: 'save',
      shippingAddress: {
        address: '10 Downing St',
        city: 'London',
        state: 'England',
        country: 'United Kingdom',
        countryCode: 'GB',
        name: 'Ada',
        phone: '08012345678',
        postalCode: 'SW1A 2AA',
      },
    });
  });
});
