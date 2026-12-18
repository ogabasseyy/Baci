import { describe, expect, it } from 'vitest';
import {
  orderAccountStatusResultSchema,
  requestOrderAccountResultSchema,
} from './piggyvest-order-account';

describe('requestOrderAccountResultSchema', () => {
  it('accepts each outcome the RPC can return', () => {
    for (const value of [
      { outcome: 'pending' },
      { outcome: 'ineligible', reason: 'order_closed' },
      {
        outcome: 'created',
        reference: 'BACI-PVINV-1',
        amount_kobo: 100,
        expiry_minutes: 1440,
        wallet_id: 'w',
      },
      {
        outcome: 'active',
        account_number: '1',
        bank_name: null,
        account_name: null,
        expires_at: '2026-11-29T00:00:00Z',
      },
    ]) {
      expect(requestOrderAccountResultSchema.safeParse(value).success).toBe(
        true
      );
    }
  });

  it('rejects an unknown outcome and a created row without an amount', () => {
    expect(
      requestOrderAccountResultSchema.safeParse({ outcome: 'x' }).success
    ).toBe(false);
    expect(
      requestOrderAccountResultSchema.safeParse({
        outcome: 'created',
        reference: 'r',
      }).success
    ).toBe(false);
  });
});

describe('orderAccountStatusResultSchema', () => {
  it('requires account fields for an active status', () => {
    expect(
      orderAccountStatusResultSchema.safeParse({ status: 'active' }).success
    ).toBe(false);
    expect(
      orderAccountStatusResultSchema.safeParse({ status: 'none' }).success
    ).toBe(true);
  });
});
