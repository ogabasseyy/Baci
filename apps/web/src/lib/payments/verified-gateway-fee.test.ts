import { describe, expect, it } from 'vitest';
import { extractVerifiedGatewayFeeNgn } from '@/lib/payments/verified-gateway-fee';

describe('extractVerifiedGatewayFeeNgn', () => {
  // Δ-0b: webhook/route.ts:1698 used `transaction.gateway_fee` which doesn't
  // exist on the column (Δ-0a) — silently 0. The verified Paystack response
  // is the only honest source. `fees` is in kobo, divide by 100 for NGN.
  describe('paystack', () => {
    it('returns the verified fee from the Paystack response in NGN', () => {
      expect(
        extractVerifiedGatewayFeeNgn('paystack', { fees: 12_525 })
      ).toBeCloseTo(125.25, 2);
    });

    it('returns 0 when fees is missing', () => {
      expect(extractVerifiedGatewayFeeNgn('paystack', {})).toBe(0);
    });

    it('returns 0 when fees is non-numeric or non-finite', () => {
      expect(extractVerifiedGatewayFeeNgn('paystack', { fees: 'oops' })).toBe(
        0
      );
      expect(
        extractVerifiedGatewayFeeNgn('paystack', { fees: Number.NaN })
      ).toBe(0);
      expect(extractVerifiedGatewayFeeNgn('paystack', null)).toBe(0);
      expect(extractVerifiedGatewayFeeNgn('paystack', undefined)).toBe(0);
    });

    it('returns 0 when fees is negative (review feedback: would over-credit merchant)', () => {
      // A negative fee subtracted from gross would inflate the net amount
      // credited to the merchant wallet. Treat as missing → 0 so settlement
      // calc falls back to a safe baseline.
      expect(extractVerifiedGatewayFeeNgn('paystack', { fees: -100 })).toBe(0);
      expect(extractVerifiedGatewayFeeNgn('paystack', { fees: -0.01 })).toBe(0);
    });
  });

  describe('korapay', () => {
    it('uses the Kora processing fee without a kobo conversion', () => {
      expect(extractVerifiedGatewayFeeNgn('korapay', { fee: 50.25 })).toBe(
        50.25
      );
      expect(extractVerifiedGatewayFeeNgn('korapay', { fee: 0 })).toBe(0);
    });
    it.each([
      null,
      undefined,
      {},
      { fee: Number.NaN },
      { fee: -5 },
      { fee: 1.001 },
      { fee: '' },
    ])('refuses to silently subsidize a missing or invalid fee %j', (payload) => {
      expect(() => extractVerifiedGatewayFeeNgn('korapay', payload)).toThrow();
    });
  });

  describe('other gateways', () => {
    it('returns 0 for unknown gateways', () => {
      expect(
        extractVerifiedGatewayFeeNgn('unknown' as never, { fees: 1000 })
      ).toBe(0);
    });
  });
});
