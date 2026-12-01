import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { loadOxygenOrderNetPayable } from './load-oxygen-order-net-payable';

function makeSupabaseMock({
  merchantId = 'merchant-1',
  customerId = 'customer-1',
  walletAmountUsed = 0,
  walletRows = [] as Record<string, unknown>[],
  savingsRows = [] as Record<string, unknown>[],
}: {
  merchantId?: string | null;
  customerId?: string | null;
  walletAmountUsed?: number | null;
  walletRows?: Record<string, unknown>[];
  savingsRows?: Record<string, unknown>[];
}) {
  return {
    from: vi.fn((table: string) => {
      if (table === 'merchants') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: merchantId ? { id: merchantId } : null,
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === 'customers') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: customerId ? { id: customerId } : null,
                  error: null,
                }),
              }),
            }),
          }),
        };
      }
      if (table === 'orders') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data:
                      walletAmountUsed === null
                        ? null
                        : { wallet_amount_used: walletAmountUsed },
                    error: null,
                  }),
                }),
              }),
            }),
          }),
        };
      }
      const rows =
        table === 'customer_wallet_transactions' ? walletRows : savingsRows;
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              eq: async () => ({ data: rows, error: null }),
            }),
          }),
        }),
      };
    }),
  } as unknown as SupabaseClient;
}

describe('loadOxygenOrderNetPayable', () => {
  it('subtracts active wallet and savings credits from gross order total even when wallet_amount_used is 0', async () => {
    const supabase = makeSupabaseMock({
      walletAmountUsed: 0,
      walletRows: [
        {
          amount: 15_000,
          status: 'completed',
          source_type: 'order_redemption',
          type: 'redemption',
        },
      ],
      savingsRows: [{ amount: 5_000, metadata: { status: 'active' } }],
    });

    const net = await loadOxygenOrderNetPayable({
      supabase,
      userId: 'user-1',
      merchantSlug: 'ogabassey',
      orderId: 'order-1',
      order: {
        total: 100_000,
        amount_paid: 0,
        payment_status: 'partially_paid',
      },
    });

    expect(net).toBe(80_000);
  });

  it('nets completed order_reversal rows back out of wallet credit', async () => {
    const supabase = makeSupabaseMock({
      walletAmountUsed: 0,
      walletRows: [
        {
          amount: 15_000,
          status: 'completed',
          source_type: 'order_redemption',
          type: 'redemption',
        },
        {
          amount: 5_000,
          status: 'completed',
          source_type: 'order_reversal',
          type: 'credit',
        },
      ],
      savingsRows: [],
    });

    const net = await loadOxygenOrderNetPayable({
      supabase,
      userId: 'user-1',
      merchantSlug: 'ogabassey',
      orderId: 'order-1',
      order: {
        total: 100_000,
        amount_paid: 0,
        payment_status: 'partially_paid',
      },
    });

    expect(net).toBe(90_000);
  });

  it('returns null when the owned customer record cannot be resolved', async () => {
    const supabase = makeSupabaseMock({ customerId: null });
    const net = await loadOxygenOrderNetPayable({
      supabase,
      userId: 'user-1',
      merchantSlug: 'ogabassey',
      orderId: 'order-1',
      order: { total: 100_000, amount_paid: 0, payment_status: 'unpaid' },
    });
    expect(net).toBeNull();
  });
});
