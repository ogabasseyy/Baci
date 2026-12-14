// @vitest-environment node

import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MyCoverPolicy } from '@/lib/mycover';
import {
  type BaseMerchantPolicyRow,
  handleMerchantPurchaseError,
  persistActiveMerchantPolicy,
} from './insurance-purchase-persistence';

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

const basePolicyRow: BaseMerchantPolicyRow = {
  order_id: 'order-1',
  order_item_id: 'item-1',
  customer_id: 'cust-1',
  merchant_id: 'merch-1',
  mycover_product_id: 'prod-1',
  mycover_reference_id: 'baci-merch-order-1-item-1',
  coverage_amount: 500_000,
  policy_type: 'gadget',
  provider_name: 'Sovereign Trust Insurance Plc',
  customer_name: 'Ada Lovelace',
  customer_email: 'ada@example.com',
  customer_phone: '+2348012345678',
  items_insured: {
    item_id: 'item-1',
    product_name: 'iPhone 15 Pro',
  },
  source: 'merchant_confirm',
};

const activePolicy: MyCoverPolicy = {
  id: 'pol-1',
  policy_number: 'MC-100',
  purchase_id: 'purch-1',
  customer_id: 'mc-cust-1',
  amount: '25000',
  is_active: true,
  certificate_url: 'https://mycover.ai/cert.pdf',
  start_date: '2026-01-01T00:00:00Z',
  expiration_date: '2027-01-01T00:00:00Z',
  product_id: 'prod-1',
  provider_id: 'prov-1',
};

function makeInsertSupabase(result: { error: { message: string } | null }) {
  const insert = vi.fn().mockResolvedValue(result);
  const eqStatus = vi.fn().mockResolvedValue({ error: null });
  const updateChain: Record<string, unknown> = {
    eq: vi.fn((col: string) =>
      col === 'status' ? eqStatus(col) : updateChain
    ),
  };
  const update = vi.fn(() => updateChain);
  return {
    insert,
    update,
    eqStatus,
    supabase: {
      from: vi.fn(() => ({ insert, update })),
    } as unknown as SupabaseClient,
  };
}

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

  it('reconciles an existing processing merchant attempt when active insert hits 23505', async () => {
    const select = vi
      .fn()
      .mockResolvedValue({ data: [{ id: 'pol-row-1' }], error: null });
    const inFn = vi.fn(() => ({ select }));
    const eqSource = vi.fn(() => ({ in: inFn }));
    const eqMerchant = vi.fn(() => ({ eq: eqSource }));
    const eqOrder = vi.fn(() => ({ eq: eqMerchant }));
    const eqRef = vi.fn(() => ({ eq: eqOrder }));
    const update = vi.fn(() => ({ eq: eqRef }));
    const insert = vi
      .fn()
      .mockResolvedValue({ error: { code: '23505', message: 'duplicate' } });
    const supabase = {
      from: vi.fn(() => ({ insert, update })),
    } as unknown as SupabaseClient;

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
    const select = vi.fn().mockResolvedValue({ data: [], error: null });
    const inFn = vi.fn(() => ({ select }));
    const eqSource = vi.fn(() => ({ in: inFn }));
    const eqMerchant = vi.fn(() => ({ eq: eqSource }));
    const eqOrder = vi.fn(() => ({ eq: eqMerchant }));
    const eqRef = vi.fn(() => ({ eq: eqOrder }));
    const update = vi.fn(() => ({ eq: eqRef }));
    const insert = vi
      .fn()
      .mockResolvedValue({ error: { code: '23505', message: 'duplicate' } });
    const supabase = {
      from: vi.fn(() => ({ insert, update })),
    } as unknown as SupabaseClient;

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

  it('reconciles an existing processing attempt when 202 retry insert hits 23505', async () => {
    const { MyCoverError } = await import('@/lib/mycover');
    const select = vi
      .fn()
      .mockResolvedValue({ data: [{ id: 'pol-row-1' }], error: null });
    const inFn = vi.fn(() => ({ select }));
    const eqSource = vi.fn(() => ({ in: inFn }));
    const eqMerchant = vi.fn(() => ({ eq: eqSource }));
    const eqOrder = vi.fn(() => ({ eq: eqMerchant }));
    const eqRef = vi.fn(() => ({ eq: eqOrder }));
    const update = vi.fn(() => ({ eq: eqRef }));
    const insert = vi
      .fn()
      .mockResolvedValue({ error: { code: '23505', message: 'duplicate' } });
    const supabase = {
      from: vi.fn(() => ({ insert, update })),
    } as unknown as SupabaseClient;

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
    const select = vi.fn().mockResolvedValue({ data: [], error: null });
    const inFn = vi.fn(() => ({ select }));
    const eqSource = vi.fn(() => ({ in: inFn }));
    const eqMerchant = vi.fn(() => ({ eq: eqSource }));
    const eqOrder = vi.fn(() => ({ eq: eqMerchant }));
    const eqRef = vi.fn(() => ({ eq: eqOrder }));
    const update = vi.fn(() => ({ eq: eqRef }));
    const insert = vi
      .fn()
      .mockResolvedValue({ error: { code: '23505', message: 'duplicate' } });
    const supabase = {
      from: vi.fn(() => ({ insert, update })),
    } as unknown as SupabaseClient;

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
