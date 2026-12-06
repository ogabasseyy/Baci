import { describe, expect, it } from 'vitest';
import { formatOrderGiglDestination } from './format-order-gigl-destination';

describe('formatOrderGiglDestination', () => {
  it('omits empty country/postcode on collapsed and expanded domestic lines', () => {
    expect(
      formatOrderGiglDestination({
        address: '12 Lagos Street, Lagos',
        city: 'Ikeja',
        state: 'Lagos',
      })
    ).toEqual({
      collapsed: '12 Lagos Street, Lagos, Ikeja',
      expanded: '12 Lagos Street, Lagos, Ikeja, Lagos',
    });
  });

  it('includes postalCode and resolved country in expanded review for international orders', () => {
    expect(
      formatOrderGiglDestination({
        address: '10 Downing St',
        city: 'London',
        state: 'Greater London',
        postalCode: 'SW1A 2AA',
        countryCode: 'GB',
      })
    ).toEqual({
      collapsed: '10 Downing St, London, Greater London',
      expanded:
        '10 Downing St, London, Greater London, SW1A 2AA, United Kingdom',
    });
  });

  it('shows conflicting country and countryCode explicitly in expanded review', () => {
    expect(
      formatOrderGiglDestination({
        address: '10 Downing St',
        city: 'London',
        state: 'Greater London',
        country: 'Nigeria',
        countryCode: 'GB',
      }).expanded
    ).toBe('10 Downing St, London, Greater London, Nigeria (GB)');
  });
});
