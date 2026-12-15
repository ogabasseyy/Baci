// @vitest-environment node

import { describe, expect, it } from 'vitest';
import { summarizeOrderAssuranceForEmail } from './order-assurance-email-summary';

describe('summarizeOrderAssuranceForEmail', () => {
  it('returns an empty object when items are missing or none have assurance', () => {
    expect(
      summarizeOrderAssuranceForEmail(undefined, 'https://ogabassey.com')
    ).toEqual({});
    expect(
      summarizeOrderAssuranceForEmail(
        [{ name: 'USB Cable', price: 5000, quantity: 1, has_assurance: false }],
        'https://ogabassey.com'
      )
    ).toEqual({});
  });

  it('sums explicit assurance_fee and trims trailing slash from merchantUrl', () => {
    expect(
      summarizeOrderAssuranceForEmail(
        [
          {
            name: ' iPhone 16 Pro ',
            price: 1_000_000,
            quantity: 1,
            has_assurance: true,
            assurance_fee: 50_000,
          },
          {
            name: 'Charger',
            price: 20_000,
            quantity: 1,
            has_assurance: false,
          },
        ],
        'https://ogabassey.com/'
      )
    ).toEqual({
      hasAssurance: true,
      assuranceFee: 50_000,
      insuredItems: ['iPhone 16 Pro'],
      assuranceHubUrl: 'https://ogabassey.com/account/assurance',
    });
  });

  it('falls back to 5% of item price * quantity when assurance_fee is missing', () => {
    expect(
      summarizeOrderAssuranceForEmail(
        [
          {
            name: 'MacBook Pro',
            price: 400_000,
            quantity: 2,
            has_assurance: true,
          },
        ],
        'https://ogabassey.com'
      )
    ).toEqual({
      hasAssurance: true,
      assuranceFee: 40_000,
      insuredItems: ['MacBook Pro'],
      assuranceHubUrl: 'https://ogabassey.com/account/assurance',
    });
  });
});
