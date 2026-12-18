import { describe, expect, it } from 'vitest';
import {
  getPaystackChannelsForCustomer,
  PAYSTACK_INTERNATIONAL_CHANNELS,
  PAYSTACK_NIGERIAN_CHANNELS,
} from './paystack-channels';

describe('getPaystackChannelsForCustomer', () => {
  it('returns card, apple_pay, and google_pay for international customers regardless of requested channels', () => {
    expect(
      getPaystackChannelsForCustomer(
        {
          billing_address: { country: 'US' },
          channels: ['card', 'bank_transfer', 'ussd'],
        },
        '+14155551234'
      )
    ).toEqual([...PAYSTACK_INTERNATIONAL_CHANNELS]);
  });

  it('returns card, apple_pay, and google_pay when billing country is missing even with a Nigerian phone', () => {
    expect(
      getPaystackChannelsForCustomer({ channels: ['card'] }, '+2348012345678')
    ).toEqual(['card', 'apple_pay', 'google_pay']);
  });

  it('preserves card, apple_pay, and google_pay for Nigerian Pay with Card checkouts while stripping bank_transfer', () => {
    expect(
      getPaystackChannelsForCustomer(
        {
          billing_address: { country: 'NG' },
          channels: [
            'card',
            'apple_pay',
            'google_pay',
            'bank_transfer',
            'mobile_money',
          ],
        },
        '+2348012345678'
      )
    ).toEqual(['card', 'apple_pay', 'google_pay']);
  });

  it('prepends card when google_pay is requested without card to satisfy Paystack API requirements', () => {
    expect(
      getPaystackChannelsForCustomer(
        {
          billing_address: { country: 'NG' },
          channels: ['google_pay'],
        },
        '+2348012345678'
      )
    ).toEqual(['card', 'google_pay']);
  });

  it('falls back to Nigerian defaults (including apple_pay and google_pay, excluding bank_transfer) when channels is omitted or empty', () => {
    expect(
      getPaystackChannelsForCustomer(
        { billing_address: { country: 'Nigeria' }, channels: [] },
        '+2348012345678'
      )
    ).toEqual([...PAYSTACK_NIGERIAN_CHANNELS]);
    expect(PAYSTACK_NIGERIAN_CHANNELS).not.toContain('bank_transfer');
  });
});
