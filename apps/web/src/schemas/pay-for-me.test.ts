import { describe, expect, it } from 'vitest';
import {
  payForMeCreditDirectSignSchema,
  payForMeInitializeSchema,
  payForMeOrderDetailsSchema,
  payForMeTokenParamSchema,
} from './pay-for-me';

describe('pay-for-me schemas', () => {
  it('accepts optional empty order details and strips blanks', () => {
    expect(
      payForMeOrderDetailsSchema.parse({
        payer_name: '  ',
        payer_email: '',
        note: '  Birthday gift  ',
      })
    ).toEqual({
      payer_name: undefined,
      payer_email: undefined,
      note: 'Birthday gift',
    });
  });

  it('rejects malformed non-empty payer_email on order details', () => {
    const result = payForMeOrderDetailsSchema.safeParse({
      payer_email: 'bad-email',
    });
    expect(result.success).toBe(false);
  });

  it('validates opaque payment link tokens', () => {
    expect(
      payForMeTokenParamSchema.safeParse('pfm_0123456789abcdef0123456789abcdef')
        .success
    ).toBe(true);
    expect(payForMeTokenParamSchema.safeParse('too-short').success).toBe(false);
  });

  it('validates payment initialization payload for Pay in Full gateways', () => {
    const parsed = payForMeInitializeSchema.parse({
      merchant_slug: 'Ogabassey',
      payer_name: 'Tunde Balogun',
      payer_email: 'Tunde@Example.com',
      payer_phone: '+2348012345678',
      gateway: 'paystack',
    });
    expect(parsed.merchant_slug).toBe('ogabassey');
    expect(parsed.payer_email).toBe('tunde@example.com');
  });

  it('validates Credit Direct sign payload for Pay for Me', () => {
    const parsed = payForMeCreditDirectSignSchema.parse({
      merchant_slug: 'ogabassey',
      payer_email: 'friend@example.com',
    });
    expect(parsed.payer_email).toBe('friend@example.com');
  });
});
