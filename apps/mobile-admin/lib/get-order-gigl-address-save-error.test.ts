import { describe, expect, it } from 'vitest';
import { getOrderGiglAddressSaveError } from './get-order-gigl-address-save-error';

describe('getOrderGiglAddressSaveError', () => {
  it('returns null when the draft is complete', () => {
    expect(
      getOrderGiglAddressSaveError({
        address: 'Example Road',
        city: 'Ikeja',
        state: 'Lagos',
        phone: '08012345678',
      })
    ).toBeNull();
  });

  it.each([
    '---()',
    'abc1',
    '0801234567890123',
    '0801+2345678',
  ])('asks for a valid recipient phone for %s', (phone) => {
    expect(
      getOrderGiglAddressSaveError({
        address: 'Example Road',
        city: 'Ikeja',
        state: 'Lagos',
        phone,
      })
    ).toBe('Enter the recipient phone to get a quote.');
  });

  it('asks for missing street, city, or state', () => {
    expect(
      getOrderGiglAddressSaveError({
        city: 'Ikeja',
        state: 'Lagos',
        phone: '08012345678',
      })
    ).toBe('Enter the street address to get a quote.');
    expect(
      getOrderGiglAddressSaveError({
        address: 'Example Road',
        state: 'Lagos',
        phone: '08012345678',
      })
    ).toBe('Enter the city to get a quote.');
    expect(
      getOrderGiglAddressSaveError({
        address: 'Example Road',
        city: 'Ikeja',
        phone: '08012345678',
      })
    ).toBe('Enter the state to get a quote.');
  });

  it('requires country confirmation before quoting an unconfirmed foreign place', () => {
    expect(
      getOrderGiglAddressSaveError(
        {
          address: '100 King Street West',
          city: 'Toronto',
          state: 'Ontario',
          phone: '08012345678',
        },
        true
      )
    ).toBe(
      'Select a shipping country or pick a place with a country to get a quote.'
    );
  });

  it('requires country metadata when a non-Nigerian state is entered without a country', () => {
    expect(
      getOrderGiglAddressSaveError({
        address: '1 Market St',
        city: 'San Francisco',
        state: 'California',
        phone: '08012345678',
      })
    ).toBe(
      'Select a shipping country or pick a place with a country to get a quote.'
    );
    expect(
      getOrderGiglAddressSaveError({
        address: '1 Market St',
        city: 'San Francisco',
        state: 'California',
        countryCode: 'US',
        phone: '08012345678',
      })
    ).toBeNull();
  });

  it('rejects conflicting country and countryCode metadata', () => {
    expect(
      getOrderGiglAddressSaveError({
        address: '10 Downing St',
        city: 'London',
        state: 'Greater London',
        country: 'Nigeria',
        countryCode: 'GB',
        phone: '08012345678',
      })
    ).toBe(
      'Select a shipping country or pick a place with a country to get a quote.'
    );
  });
});
