import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/headers', () => ({
  cookies: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
}));

import { cookies } from 'next/headers';
import { createClient } from '@/lib/supabase/server';
import { getInitialOrderPolicies } from './initial-order-policies';

describe('getInitialOrderPolicies', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(cookies).mockResolvedValue({} as never);
  });

  it('returns policy summaries scoped to order and merchant', async () => {
    const policies = [{ id: 'pol-1', status: 'active' }];
    const order = vi.fn().mockResolvedValue({ data: policies, error: null });
    const eqMerchant = vi.fn(() => ({ order }));
    const eqOrder = vi.fn(() => ({ eq: eqMerchant }));
    const select = vi.fn(() => ({ eq: eqOrder }));
    const from = vi.fn(() => ({ select }));
    vi.mocked(createClient).mockReturnValue({ from } as never);

    await expect(
      getInitialOrderPolicies('order-1', 'merchant-1')
    ).resolves.toEqual(policies);
    expect(from).toHaveBeenCalledWith('order_insurance_policies');
    expect(eqOrder).toHaveBeenCalledWith('order_id', 'order-1');
    expect(eqMerchant).toHaveBeenCalledWith('merchant_id', 'merchant-1');
  });

  it('fails open with an empty array on query error or missing request scope', async () => {
    const order = vi
      .fn()
      .mockResolvedValue({ data: null, error: { message: 'db down' } });
    const from = vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({ eq: vi.fn(() => ({ order })) })),
      })),
    }));
    vi.mocked(createClient).mockReturnValue({ from } as never);

    await expect(
      getInitialOrderPolicies('order-1', 'merchant-1')
    ).resolves.toEqual([]);

    vi.mocked(cookies).mockRejectedValueOnce(
      new Error('outside request scope')
    );
    await expect(
      getInitialOrderPolicies('order-1', 'merchant-1')
    ).resolves.toEqual([]);
  });
});
