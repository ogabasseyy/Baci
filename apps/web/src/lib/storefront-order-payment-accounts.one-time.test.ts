import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { resolveStorefrontOrderPaymentAccounts } from './storefront-order-payment-accounts';

const NOW = new Date('2026-11-28T12:00:00.000Z');
const paystackRow = {
  order_id: 'order-1',
  id: 'p1',
  account_name: 'Shop/ORD',
  account_number: '2222222222',
  bank_name: 'Paystack-Titan',
  assigned_at: '2026-11-28T11:30:00.000Z',
  assignment_customer_email_source: null,
  created_at: '2026-11-28T11:30:00.000Z',
  expires_at: '2026-11-28T13:30:00.000Z',
  provider: 'paystack',
};
const oneTimeRow = (overrides: Record<string, unknown> = {}) => ({
  order_id: 'order-1',
  id: 'v1',
  account_name: 'Acme/Store',
  account_number: '3000000001',
  bank_name: 'POCKET',
  assigned_at: '2026-11-28T10:00:00.000Z',
  assignment_customer_email_source: null,
  created_at: '2026-11-28T10:00:00.000Z',
  expires_at: '2026-11-29T10:00:00.000Z',
  // The RPC already maps the provider; the raw name must be tolerated too.
  provider: 'one_time',
  ...overrides,
});

function client(rows: unknown[]) {
  return {
    rpc: vi.fn((fn: string) =>
      Promise.resolve({
        data: fn === 'get_customer_order_payment_accounts' ? rows : [],
        error: null,
      })
    ),
  } as unknown as SupabaseClient;
}

async function resolve(rows: unknown[], paymentStatus = 'unpaid') {
  const result = await resolveStorefrontOrderPaymentAccounts(
    client(rows),
    [{ id: 'order-1', payment_status: paymentStatus }],
    NOW
  );
  return result.paymentAccountsByOrderId.get('order-1') ?? null;
}

describe('resolveStorefrontOrderPaymentAccounts one-time accounts', () => {
  it('shows an active one-time account ahead of Paystack', async () => {
    expect((await resolve([paystackRow, oneTimeRow()]))?.account_number).toBe(
      '3000000001'
    );
  });

  it('shows Paystack when the one-time account is expired or used', async () => {
    const used = oneTimeRow({ expires_at: '2026-11-28T11:00:00.000Z' });
    expect((await resolve([paystackRow, used]))?.account_number).toBe(
      '2222222222'
    );
  });

  it('ignores a one-time account without an expiry', async () => {
    const open = oneTimeRow({ expires_at: null });
    expect((await resolve([paystackRow, open]))?.account_number).toBe(
      '2222222222'
    );
    expect(await resolve([open])).toBeNull();
  });

  it('never exposes the provider name, even from an unmapped row', async () => {
    const raw = oneTimeRow({ provider: 'piggyvest' });
    const account = await resolve([paystackRow, raw]);
    expect(account?.account_number).toBe('3000000001');
    expect(JSON.stringify(account)).not.toContain('piggyvest');
    expect(account?.provider).toBe('one_time');
  });
});
