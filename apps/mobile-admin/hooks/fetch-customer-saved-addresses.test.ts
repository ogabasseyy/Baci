import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchCustomerSavedAddresses } from './fetch-customer-saved-addresses';

const mocks = vi.hoisted(() => ({
  calls: [] as Array<{ method: string; args: unknown[] }>,
  result: {
    data: { saved_addresses: [{ address: 'Plot 14' }] } as {
      saved_addresses: unknown;
    } | null,
    error: null as Error | null,
  },
}));

vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: (table: string) => {
      const query = {
        eq: (...args: unknown[]) => {
          mocks.calls.push({ args, method: `${table}.eq` });
          return query;
        },
        is: (...args: unknown[]) => {
          mocks.calls.push({ args, method: `${table}.is` });
          return query;
        },
        select: (...args: unknown[]) => {
          mocks.calls.push({ args, method: `${table}.select` });
          return query;
        },
        maybeSingle: async () => mocks.result,
      };
      return query;
    },
  },
}));

describe('fetchCustomerSavedAddresses', () => {
  beforeEach(() => {
    mocks.calls = [];
    mocks.result = {
      data: { saved_addresses: [{ address: 'Plot 14' }] },
      error: null,
    };
  });

  it('scopes the saved-address lookup to the selected active customer', async () => {
    await expect(
      fetchCustomerSavedAddresses('merchant-1', 'customer-1')
    ).resolves.toEqual([{ address: 'Plot 14' }]);
    expect(mocks.calls).toEqual([
      { method: 'customers.select', args: ['saved_addresses'] },
      { method: 'customers.eq', args: ['merchant_id', 'merchant-1'] },
      { method: 'customers.eq', args: ['id', 'customer-1'] },
      { method: 'customers.is', args: ['deleted_at', null] },
    ]);
  });

  it('rethrows Supabase lookup errors', async () => {
    mocks.result = { data: null, error: new Error('Lookup failed') };
    await expect(
      fetchCustomerSavedAddresses('merchant-1', 'customer-1')
    ).rejects.toThrow('Lookup failed');
  });
});
