import { describe, expect, it } from 'vitest';
import {
  ONE_TIME_ORDER_ACCOUNT_PROVIDER,
  selectPreferredOrderPaymentAccount,
  toCustomerFacingOrderAccountProvider,
} from './select-preferred-order-payment-account';

const NOW = new Date('2026-11-28T12:00:00.000Z');

const paystack = {
  account_name: 'Shop/ORD',
  account_number: '2222222222',
  bank_name: 'Paystack-Titan',
  created_at: '2026-11-28T11:30:00.000Z',
  expires_at: '2026-11-28T13:30:00.000Z',
  provider: 'paystack',
};
const oneTime = (overrides: Record<string, unknown> = {}) => ({
  account_name: 'Acme/Store',
  account_number: '3000000001',
  bank_name: 'POCKET',
  // Older than the Paystack row: only the provider rank can make it win.
  created_at: '2026-11-28T10:00:00.000Z',
  expires_at: '2026-11-29T10:00:00.000Z',
  provider: 'piggyvest',
  ...overrides,
});

describe('one-time account precedence', () => {
  it('ranks an active one-time account above Paystack', () => {
    expect(
      selectPreferredOrderPaymentAccount([paystack, oneTime()], NOW)
        ?.account_number
    ).toBe('3000000001');
  });

  it('ranks the opaque customer label the same way', () => {
    const labelled = oneTime({ provider: ONE_TIME_ORDER_ACCOUNT_PROVIDER });
    expect(
      selectPreferredOrderPaymentAccount([paystack, labelled], NOW)
        ?.account_number
    ).toBe('3000000001');
  });

  it('falls back to Paystack once the one-time account expired', () => {
    const expired = oneTime({ expires_at: '2026-11-28T11:59:00.000Z' });
    expect(
      selectPreferredOrderPaymentAccount([paystack, expired], NOW)
        ?.account_number
    ).toBe('2222222222');
  });

  it('falls back to Paystack inside the delivery buffer', () => {
    const closing = oneTime({ expires_at: '2026-11-28T12:10:00.000Z' });
    expect(
      selectPreferredOrderPaymentAccount([paystack, closing], NOW, {
        expiryBufferMs: 15 * 60 * 1000,
      })?.account_number
    ).toBe('2222222222');
  });

  it('treats a one-time account without an expiry as ineligible', () => {
    const open = oneTime({ expires_at: null });
    expect(
      selectPreferredOrderPaymentAccount([paystack, open], NOW)?.account_number
    ).toBe('2222222222');
    expect(selectPreferredOrderPaymentAccount([open], NOW)).toBeNull();
    // Even a historical (paid) document never trusts a number with no expiry.
    expect(
      selectPreferredOrderPaymentAccount([open], NOW, {
        allowExpiredPaystackAccount: true,
      })
    ).toBeNull();
  });

  it('keeps an expired one-time account only for a paid historical document', () => {
    const used = oneTime({ expires_at: '2026-11-28T11:00:00.000Z' });
    expect(selectPreferredOrderPaymentAccount([used], NOW)).toBeNull();
    expect(
      selectPreferredOrderPaymentAccount([used], NOW, {
        allowExpiredPaystackAccount: true,
      })?.account_number
    ).toBe('3000000001');
  });

  it('keeps Paystack ahead of other providers', () => {
    const other = { ...paystack, provider: 'korapay', account_number: '9' };
    expect(
      selectPreferredOrderPaymentAccount([other, paystack], NOW)?.account_number
    ).toBe('2222222222');
  });
});

describe('toCustomerFacingOrderAccountProvider', () => {
  it('replaces the provider name and leaves other values alone', () => {
    expect(toCustomerFacingOrderAccountProvider('piggyvest')).toBe('one_time');
    expect(toCustomerFacingOrderAccountProvider('paystack')).toBe('paystack');
    expect(toCustomerFacingOrderAccountProvider(null)).toBeNull();
    expect(toCustomerFacingOrderAccountProvider(undefined)).toBeNull();
  });
});
