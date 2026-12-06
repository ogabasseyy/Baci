import { describe, expect, it, vi } from 'vitest';
import {
  getOrderGiglAddressSignature,
  invalidateOrderGiglFundingQueries,
  isOrderGiglQuoteFresh,
  toCompleteOrderGiglReceiver,
  toOrderGiglAddressDraft,
  toOrderGiglWalletState,
} from './order-gigl-shipping-state';

const quote = {
  id: 'b2152ea0-831d-4387-b4c1-5dcf29a74c54',
  provider: 'GIGL' as const,
  serviceTier: 'Express',
  carrierName: 'GIG Logistics',
  displayName: 'Door Delivery',
  estimatedDays: 2,
  price: 11000,
  currency: 'NGN' as const,
  pickupIncluded: true,
  insuranceIncluded: false,
  expiresAt: '2026-09-01T18:00:00.000Z',
};

describe('order GIG shipping state', () => {
  it('changes the address signature when only Google coordinates change', () => {
    const first = getOrderGiglAddressSignature({
      address: '1 Allen Avenue',
      latitude: 6.601,
      longitude: 3.351,
      phone: '08012345678',
    });
    const second = getOrderGiglAddressSignature({
      address: '1 Allen Avenue',
      latitude: 6.602,
      longitude: 3.352,
      phone: '08012345678',
    });
    expect(second).not.toBe(first);
  });

  it('includes normalized postalCode in the bound-quote signature and draft', () => {
    const first = getOrderGiglAddressSignature({
      address: '10 Downing St',
      city: 'London',
      state: 'England',
      country: 'United Kingdom',
      countryCode: 'GB',
      postalCode: ' sw1a 1aa ',
      phone: '08012345678',
    });
    const sameNormalized = getOrderGiglAddressSignature({
      address: '10 Downing St',
      city: 'London',
      state: 'England',
      country: 'United Kingdom',
      countryCode: 'GB',
      postalCode: 'SW1A 1AA',
      phone: '08012345678',
    });
    const changedPostal = getOrderGiglAddressSignature({
      address: '10 Downing St',
      city: 'London',
      state: 'England',
      country: 'United Kingdom',
      countryCode: 'GB',
      postalCode: 'SW1A 2AA',
      phone: '08012345678',
    });
    expect(sameNormalized).toBe(first);
    expect(changedPostal).not.toBe(first);
    expect(
      toOrderGiglAddressDraft({
        address: '10 Downing St',
        postalCode: ' SW1A 2AA ',
      })
    ).toEqual({
      address: '10 Downing St',
      postalCode: 'SW1A 2AA',
    });
  });

  it('treats quotes inside the submit safety window as stale', () => {
    expect(
      isOrderGiglQuoteFresh(quote, Date.parse('2026-09-01T17:59:29Z'))
    ).toBe(true);
    expect(
      isOrderGiglQuoteFresh(quote, Date.parse('2026-09-01T17:59:30Z'))
    ).toBe(false);
  });

  it('never invents missing address fields', () => {
    const draft = toOrderGiglAddressDraft({
      address: '1 Allen',
      phone: '08012345678',
    });
    expect(draft).toEqual({ address: '1 Allen', phone: '08012345678' });
    expect(toCompleteOrderGiglReceiver(draft)).toBeUndefined();
  });

  it('includes normalized country metadata in initial address signatures and drafts', () => {
    expect(
      getOrderGiglAddressSignature({
        address: '1 Allen',
        city: 'Ikeja',
        state: 'Lagos',
        country: 'Ghana',
        countryCode: 'gh',
        phone: '08012345678',
      })
    ).not.toBe(
      getOrderGiglAddressSignature({
        address: '1 Allen',
        city: 'Ikeja',
        state: 'Lagos',
        country: 'Nigeria',
        countryCode: 'NG',
        phone: '08012345678',
      })
    );
    expect(
      getOrderGiglAddressSignature({
        address: '1 Allen',
        country: '  nigeria ',
        countryCode: ' ng ',
      })
    ).toBe(
      getOrderGiglAddressSignature({
        address: '1 Allen',
        country: 'Nigeria',
        countryCode: 'NG',
      })
    );
    expect(
      toOrderGiglAddressDraft({
        address: '1 Allen',
        country: ' Nigeria ',
        countryCode: ' ng ',
        phone: '08012345678',
      })
    ).toEqual({
      address: '1 Allen',
      country: 'Nigeria',
      countryCode: 'NG',
      phone: '08012345678',
    });
  });

  it('accepts a coordinate-only Google address and forwards its paired coordinates', () => {
    const draft = toOrderGiglAddressDraft({
      address: 'Google place',
      phone: '08012345678',
      latitude: 6.6018,
      longitude: 3.3515,
    });

    expect(draft).toEqual({
      address: 'Google place',
      phone: '08012345678',
      latitude: 6.6018,
      longitude: 3.3515,
    });
    expect(toCompleteOrderGiglReceiver(draft)).toEqual(draft);
    expect(
      toCompleteOrderGiglReceiver({ ...draft, postalCode: ' M5X 1A9 ' })
    ).toEqual({ ...draft, postalCode: 'M5X 1A9' });
    expect(
      toCompleteOrderGiglReceiver({ ...draft, postalCode: '   ' })
    ).toEqual({ ...draft, postalCode: '' });
  });

  it('rejects incomplete or non-finite coordinate pairs', () => {
    expect(
      toCompleteOrderGiglReceiver({
        address: 'Google place',
        phone: '08012345678',
        latitude: 6.6018,
      })
    ).toBeUndefined();
    expect(
      toCompleteOrderGiglReceiver({
        address: 'Google place',
        phone: '08012345678',
        latitude: 91,
        longitude: 3.3515,
      })
    ).toBeUndefined();
  });

  it('invalidates every order and wallet view after observed funding', () => {
    const invalidateQueries = vi.fn();
    invalidateOrderGiglFundingQueries(
      { invalidateQueries } as never,
      'order-1'
    );
    expect(invalidateQueries).toHaveBeenLastCalledWith({
      queryKey: ['merchant-wallet'],
    });
    expect(invalidateQueries).toHaveBeenCalledTimes(5);
  });
});

describe('toOrderGiglWalletState', () => {
  it('keeps the paidByBaci marker for platform-funded merchants', () => {
    expect(
      toOrderGiglWalletState({
        availableBalance: 0,
        canBook: true,
        paidByBaci: true,
        shortfall: 0,
      })
    ).toMatchObject({ canBook: true, paidByBaci: true });
  });

  it('omits the marker for normal wallet merchants', () => {
    expect(
      toOrderGiglWalletState({
        availableBalance: 5,
        canBook: false,
        shortfall: 1,
      })
    ).not.toHaveProperty('paidByBaci');
  });
});
