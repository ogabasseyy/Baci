import { describe, expect, it } from 'vitest';
import { selectInvoicePaymentAccountForRows } from './invoice-payment-account';

const NOW = new Date('2026-11-28T12:00:00.000Z');
const paystack = {
  id: '00000000-0000-4000-8000-000000000002',
  account_number: '2222222222',
  bank_name: 'Paystack-Titan',
  account_name: 'Shop/ORD',
  created_at: '2026-11-28T11:30:00.000Z',
  assigned_at: '2026-11-28T11:30:00.000Z',
  expires_at: '2026-11-28T13:30:00.000Z',
  provider: 'paystack',
};
const oneTime = (overrides: Record<string, unknown> = {}) => ({
  id: '00000000-0000-4000-8000-000000000001',
  account_number: '3000000001',
  bank_name: 'POCKET',
  account_name: 'Acme/Store',
  created_at: '2026-11-28T10:00:00.000Z',
  assigned_at: '2026-11-28T10:00:00.000Z',
  expires_at: '2026-11-29T10:00:00.000Z',
  provider: 'piggyvest',
  ...overrides,
});

describe('selectInvoicePaymentAccountForRows one-time accounts', () => {
  it('prints an active one-time account ahead of Paystack on an unpaid invoice', () => {
    expect(
      selectInvoicePaymentAccountForRows([paystack, oneTime()], [], false, NOW)
        ?.account_number
    ).toBe('3000000001');
  });

  it('falls back to Paystack when the one-time account is inside the 15 minute buffer', () => {
    const closing = oneTime({ expires_at: '2026-11-28T12:10:00.000Z' });
    expect(
      selectInvoicePaymentAccountForRows([paystack, closing], [], false, NOW)
        ?.account_number
    ).toBe('2222222222');
  });

  it('falls back to Paystack once the one-time account was used (expired at claim)', () => {
    const used = oneTime({ expires_at: '2026-11-28T11:45:00.000Z' });
    expect(
      selectInvoicePaymentAccountForRows([paystack, used], [], false, NOW)
        ?.account_number
    ).toBe('2222222222');
  });

  it('never prints a one-time account that has no expiry', () => {
    const open = oneTime({ expires_at: null });
    expect(
      selectInvoicePaymentAccountForRows([paystack, open], [], false, NOW)
        ?.account_number
    ).toBe('2222222222');
    expect(
      selectInvoicePaymentAccountForRows([open], [], false, NOW)
    ).toBeNull();
  });

  it('keeps the used account on a paid invoice as the payment record', () => {
    const used = oneTime({ expires_at: '2026-11-28T11:45:00.000Z' });
    expect(
      selectInvoicePaymentAccountForRows([used], [], true, NOW)?.account_number
    ).toBe('3000000001');
  });
});
