import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { fetchCustomerCanCancelFlag } from './fetch-customer-can-cancel-flag';

describe('fetchCustomerCanCancelFlag', () => {
  it('returns true when customer_order_can_cancel RPC returns true', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: true, error: null });

    const result = await fetchCustomerCanCancelFlag(
      { rpc } as unknown as Pick<SupabaseClient, 'rpc'>,
      'order-123'
    );

    expect(result).toBe(true);
    expect(rpc).toHaveBeenCalledExactlyOnceWith('customer_order_can_cancel', {
      p_order_id: 'order-123',
    });
  });

  it('returns false when customer_order_can_cancel RPC returns false or null', async () => {
    const rpcFalse = vi.fn().mockResolvedValue({ data: false, error: null });
    const rpcNull = vi.fn().mockResolvedValue({ data: null, error: null });

    await expect(
      fetchCustomerCanCancelFlag(
        { rpc: rpcFalse } as unknown as Pick<SupabaseClient, 'rpc'>,
        'order-123'
      )
    ).resolves.toBe(false);
    await expect(
      fetchCustomerCanCancelFlag(
        { rpc: rpcNull } as unknown as Pick<SupabaseClient, 'rpc'>,
        'order-123'
      )
    ).resolves.toBe(false);
  });

  it('fails closed to false when the RPC errors', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: true,
      error: { message: 'permission denied' },
    });

    const result = await fetchCustomerCanCancelFlag(
      { rpc } as unknown as Pick<SupabaseClient, 'rpc'>,
      'order-123'
    );

    expect(result).toBe(false);
  });
});
