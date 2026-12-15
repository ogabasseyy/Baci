import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';

const mockNotify = vi.fn();
vi.mock('@/lib/insurance/notify-activate-protection', () => ({
  maybeNotifyActivateProtection: (...args: unknown[]) => mockNotify(...args),
}));

import { handlePolicyPurchased } from './webhook-policy-handlers';

function makeFallbackPolicyChain(matchingColumn: string) {
  let lastOp: 'select' | 'update' = 'select';
  let currentEq: [string, unknown] | undefined;
  const recorded: {
    update?: Record<string, unknown>;
    eq?: [string, unknown];
  } = {};
  const chain = {
    update: (payload: Record<string, unknown>) => {
      lastOp = 'update';
      recorded.update = payload;
      return chain;
    },
    eq: (column: string, value: unknown) => {
      currentEq = [column, value];
      return chain;
    },
    neq: () => chain,
    select: () => {
      if (!recorded.update) lastOp = 'select';
      return chain;
    },
    maybeSingle: () => {
      if (lastOp === 'update') {
        recorded.eq = currentEq;
        return Promise.resolve({
          data: { id: 'row-1', order_id: 'order-1' },
          error: null,
        });
      }
      return Promise.resolve({
        data:
          currentEq?.[0] === matchingColumn
            ? { status: 'processing', inspection_status: 'pending' }
            : null,
        error: null,
      });
    },
  };
  return {
    recorded,
    supabase: {
      from: () => {
        lastOp = 'select';
        currentEq = undefined;
        return chain;
      },
    } as unknown as SupabaseClient,
  };
}

describe('handlePolicyPurchased fallback reconciliation', () => {
  it('persists data.id into mycover_policy_id when policy.created reconciles via request/reference fallback', async () => {
    const { supabase, recorded } = makeFallbackPolicyChain(
      'mycover_reference_id'
    );

    await handlePolicyPurchased(
      supabase,
      {
        id: 'pol-from-data-id',
        reference_id: 'baci-act-1',
        policy_number: 'MC-100',
        expiration_date: '2028-06-30T00:00:00.000Z',
      },
      'policy.created'
    );

    expect(recorded.eq).toEqual(['mycover_reference_id', 'baci-act-1']);
    expect(recorded.update).toMatchObject({
      status: 'active',
      mycover_policy_id: 'pol-from-data-id',
    });
    expect(recorded.update).not.toHaveProperty('mycover_purchase_id');
  });

  it('persists data.id into mycover_purchase_id (not mycover_policy_id) when purchase.successful reconciles via fallback', async () => {
    const { supabase, recorded } =
      makeFallbackPolicyChain('mycover_request_id');

    await handlePolicyPurchased(
      supabase,
      {
        id: 'purch-from-data-id',
        request_id: 'req-act-1',
        policy_number: 'MC-101',
        expiration_date: '2028-06-30T00:00:00.000Z',
      },
      'purchase.successful'
    );

    expect(recorded.eq).toEqual(['mycover_request_id', 'req-act-1']);
    expect(recorded.update).toMatchObject({
      status: 'active',
      mycover_purchase_id: 'purch-from-data-id',
    });
    expect(recorded.update).not.toHaveProperty('mycover_policy_id');
  });

  it('reconciles pending rows via mycover_provider_reference_id when webhook omits request_id', async () => {
    const { supabase, recorded } = makeFallbackPolicyChain(
      'mycover_provider_reference_id'
    );

    await handlePolicyPurchased(
      supabase,
      {
        id: 'pol-from-provider-ref',
        reference_id: 'mc-gen-ref-99',
        policy_number: 'MC-202',
        expiration_date: '2028-06-30T00:00:00.000Z',
      },
      'policy.purchased'
    );

    expect(recorded.eq).toEqual([
      'mycover_provider_reference_id',
      'mc-gen-ref-99',
    ]);
    expect(recorded.update).toMatchObject({
      status: 'active',
      mycover_policy_id: 'pol-from-provider-ref',
    });
  });
});
