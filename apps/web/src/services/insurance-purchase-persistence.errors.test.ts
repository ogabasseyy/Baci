// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { handleMerchantPurchaseError } from './insurance-purchase-persistence';
import {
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

describe('insurance-purchase-persistence error & duplicate handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('marks the processing claim as failed for explicit 4xx or pre-initiation errors', async () => {
    const { MyCoverError } = await import('@/lib/mycover');
    const explicit400 = makeInsertSupabase({ error: null });

    const res400 = await handleMerchantPurchaseError({
      supabase: explicit400.supabase,
      error: new MyCoverError('Invalid serial number', 400),
      basePolicyRow,
      referenceId: basePolicyRow.mycover_reference_id,
      insuredValue: 500_000,
      orderId: 'order-1',
      itemId: 'item-1',
      initiationAttempted: true,
    });

    expect(explicit400.insert).not.toHaveBeenCalled();
    expect(explicit400.update).toHaveBeenCalledWith({
      status: 'failed',
      activation_failure_reason: 'Invalid serial number',
    });
    expect(explicit400.eqStatus).toHaveBeenCalledWith('status');
    expect(res400).toEqual({
      success: false,
      error: 'Invalid serial number',
      itemId: 'item-1',
    });

    const preInit = makeInsertSupabase({ error: null });
    const resPre = await handleMerchantPurchaseError({
      supabase: preInit.supabase,
      error: new Error('Photo URL not allowlisted'),
      basePolicyRow,
      referenceId: basePolicyRow.mycover_reference_id,
      insuredValue: 500_000,
      orderId: 'order-1',
      itemId: 'item-1',
      initiationAttempted: false,
    });
    expect(preInit.update).toHaveBeenCalledWith({
      status: 'failed',
      activation_failure_reason: 'Photo URL not allowlisted',
    });
    expect(resPre).toEqual({
      success: false,
      error: 'Photo URL not allowlisted',
      itemId: 'item-1',
    });
  });

  it('preserves the processing reservation for ambiguous network, 5xx, 408, and 429 initiation errors', async () => {
    const { MyCoverError } = await import('@/lib/mycover');

    for (const err of [
      new Error('socket hang up'),
      new MyCoverError('Upstream timeout', 503),
      new MyCoverError('Request timeout', 408),
      new MyCoverError('Rate limited', 429),
    ]) {
      const { supabase, insert, update } = makeInsertSupabase({ error: null });
      const res = await handleMerchantPurchaseError({
        supabase,
        error: err,
        basePolicyRow,
        referenceId: basePolicyRow.mycover_reference_id,
        insuredValue: 500_000,
        orderId: 'order-1',
        itemId: 'item-1',
        initiationAttempted: true,
      });

      expect(insert).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
      expect(res).toEqual({
        success: false,
        status: 'processing',
        error: err.message,
        itemId: 'item-1',
      });
    }
  });

  it('reconciles an existing processing attempt when 202 retry insert hits 23505', async () => {
    const { MyCoverError } = await import('@/lib/mycover');
    const { supabase, update, inFn } = makeDuplicateUpdateSupabase([
      { id: 'pol-row-1' },
    ]);

    const res = await handleMerchantPurchaseError({
      supabase,
      error: new MyCoverError('Still processing', 202, {
        pending: true,
        requestId: 'req-retry-2',
        referenceId: 'ref-retry-2',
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
      requestId: 'req-retry-2',
      itemId: 'item-1',
    });
    expect(inFn).toHaveBeenCalledWith('status', ['processing']);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'processing',
        mycover_request_id: 'req-retry-2',
        mycover_provider_reference_id: 'ref-retry-2',
      })
    );
  });

  it('fails closed when 202 retry insert hits 23505 on a non-processing row', async () => {
    const { MyCoverError } = await import('@/lib/mycover');
    const { supabase } = makeDuplicateUpdateSupabase([]);

    const res = await handleMerchantPurchaseError({
      supabase,
      error: new MyCoverError('Still processing', 202, {
        pending: true,
        requestId: 'req-retry-3',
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
});
