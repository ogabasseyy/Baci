import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { readCustomerWalletBalance } from './read-customer-wallet-balance';

function createSupabaseMock(result: {
  data: { available_balance?: unknown } | null;
  error: { message: string } | null;
}) {
  const maybeSingle = vi.fn().mockResolvedValue(result);
  const eq = vi.fn();
  const chain = { eq, maybeSingle };
  eq.mockReturnValue(chain);
  const select = vi.fn().mockReturnValue(chain);
  const from = vi.fn().mockReturnValue({ select });
  return {
    eq,
    from,
    maybeSingle,
    select,
    supabase: { from } as unknown as SupabaseClient,
  };
}

describe('readCustomerWalletBalance', () => {
  it('reads NGN balance from customer_wallets by default', async () => {
    const mock = createSupabaseMock({
      data: { available_balance: '1500' },
      error: null,
    });

    const balance = await readCustomerWalletBalance({
      customerId: 'cust-1',
      merchantId: 'merch-1',
      supabase: mock.supabase,
    });

    expect(balance).toBe(1500);
    expect(mock.from).toHaveBeenCalledWith('customer_wallets');
    expect(mock.select).toHaveBeenCalledWith('available_balance');
  });

  it('reads USDT balance from customer_wallet_accounts when currency is USDT', async () => {
    const mock = createSupabaseMock({
      data: { available_balance: '12.50' },
      error: null,
    });

    const balance = await readCustomerWalletBalance({
      currency: 'USDT',
      customerId: 'cust-1',
      merchantId: 'merch-1',
      supabase: mock.supabase,
    });

    expect(balance).toBe(12.5);
    expect(mock.from).toHaveBeenCalledWith('customer_wallet_accounts');
    expect(mock.eq).toHaveBeenCalledWith('currency', 'USDT');
  });

  it('throws when the wallet query fails', async () => {
    const mock = createSupabaseMock({
      data: null,
      error: { message: 'boom' },
    });

    await expect(
      readCustomerWalletBalance({
        currency: 'USDT',
        customerId: 'cust-1',
        merchantId: 'merch-1',
        supabase: mock.supabase,
      })
    ).rejects.toThrow('Failed to read customer USDT wallet balance: boom');
  });
});
