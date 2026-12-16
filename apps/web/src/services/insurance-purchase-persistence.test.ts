// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  handleMerchantPurchaseError,
  persistActiveMerchantPolicy,
} from './insurance-purchase-persistence';
import {
  activePolicy,
  basePolicyRow,
  makeDuplicateUpdateSupabase,
  makeInsertSupabase,
} from './insurance-purchase-persistence.test-support';

vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock('@/lib/mycover', () => {
  class MockMyCoverError extends Error {
    status: number;
    details?: unknown;
    constructor(message: string, status: number, details?: unknown) {
      super(message);
      this.name = 'MyCoverError';
      this.status = status;
      this.details = details;
    }
  }
  return {
    MyCoverError: MockMyCoverError,
  };
});

describe('insurance-purchase-persistence', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('persists an active policy record and returns success', async () => {
    const { supabase, insert } = makeInsertSupabase({ error: null });

    const res = await persistActiveMerchantPolicy({
      supabase,
      basePolicyRow,
      policy: activePolicy,
      orderId: 'order-1',
      itemId: 'item-1',
    });

    expect(res).toEqual({
      success: true,
      policyNumber: 'MC-100',
      itemId: 'item-1',
    });
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'active',
        mycover_policy_id: 'pol-1',
        mycover_policy_number: 'MC-100',
        premium_amount: 25_000,
      })
    );
  });

  it('returns failure if active policy persistence fails in DB', async () => {
    const { supabase } = makeInsertSupabase({ error: { message: 'db down' } });

    const res = await persistActiveMerchantPolicy({
      supabase,
      basePolicyRow,
      policy: activePolicy,
      orderId: 'order-1',
      itemId: 'item-1',
    });

    expect(res).toMatchObject({
      success: false,
      itemId: 'item-1',
      error: expect.stringContaining('could not be saved locally'),
    });
  });

  it('persists processing row when MyCover throws 202 pending error', async () => {
    const { MyCoverError } = await import('@/lib/mycover');
    const { supabase, insert } = makeInsertSupabase({ error: null });

    const res = await handleMerchantPurchaseError({
      supabase,
      error: new MyCoverError('Still processing', 202, {
        pending: true,
        requestId: 'req-9',
        referenceId: 'ref-9',
      }),
      basePolicyRow,
      referenceId: basePolicyRow.mycover_reference_id,
      insuredValue: 500_000,
      orderId: 'order-1',
      itemId: 'item-1',
    });

    expect(res).toEqual({
      success: true,
      status: 'processing',
      requestId: 'req-9',
      itemId: 'item-1',
    });
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'processing',
        inspection_status: 'pending',
        mycover_policy_id: null,
        mycover_request_id: 'req-9',
        mycover_reference_id: basePolicyRow.mycover_reference_id,
        mycover_provider_reference_id: 'ref-9',
        premium_amount: 25_000,
      })
    );
  });

  it('returns failure if persisting a pending 202 policy fails in DB', async () => {
    const { MyCoverError } = await import('@/lib/mycover');
    const { supabase } = makeInsertSupabase({ error: { message: 'rls' } });

    const res = await handleMerchantPurchaseError({
      supabase,
      error: new MyCoverError('Still processing', 202, {
        pending: true,
        requestId: 'req-9',
      }),
      basePolicyRow,
      referenceId: basePolicyRow.mycover_reference_id,
      insuredValue: 500_000,
      orderId: 'order-1',
      itemId: 'item-1',
    });

    expect(res).toMatchObject({
      success: false,
      itemId: 'item-1',
      error: expect.stringContaining('could not be saved locally'),
    });
  });

  it('reconciles an existing processing merchant attempt when active insert hits 23505', async () => {
    const { supabase, eqRef, inFn } = makeDuplicateUpdateSupabase([
      { id: 'pol-row-1' },
    ]);

    const res = await persistActiveMerchantPolicy({
      supabase,
      basePolicyRow,
      policy: activePolicy,
      orderId: 'order-1',
      itemId: 'item-1',
    });

    expect(res).toEqual({
      success: true,
      policyNumber: 'MC-100',
      itemId: 'item-1',
    });
    expect(eqRef).toHaveBeenCalledWith(
      'mycover_reference_id',
      basePolicyRow.mycover_reference_id
    );
    expect(inFn).toHaveBeenCalledWith('status', ['processing', 'active']);
  });

  it('refuses to overwrite a terminal row when 23505 update matches zero rows', async () => {
    const { supabase } = makeDuplicateUpdateSupabase([]);

    const res = await persistActiveMerchantPolicy({
      supabase,
      basePolicyRow,
      policy: activePolicy,
      orderId: 'order-1',
      itemId: 'item-1',
    });

    expect(res).toMatchObject({
      success: false,
      itemId: 'item-1',
      error: expect.stringContaining('could not be saved locally'),
    });
  });
});
