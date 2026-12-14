import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';

const mockNotify = vi.fn();
vi.mock('@/lib/insurance/notify-activate-protection', () => ({
  maybeNotifyActivateProtection: (...args: unknown[]) => mockNotify(...args),
}));

import {
  handlePolicyExpired,
  handlePolicyPurchased,
  handlePolicyPurchaseFailed,
  handlePolicyRenewed,
  handlePolicyUpdated,
} from './webhook-policy-handlers';

/** A from()/update()/eq()/select()/maybeSingle() chain returning `result`. */
function makePolicyChain(
  result: { data: unknown; error: unknown },
  selectResult?: { data: unknown; error: unknown }
) {
  let lastOp: 'select' | 'update' = 'select';
  const calls: { update?: Record<string, unknown>; eq?: [string, unknown] } =
    {};
  const chain = {
    update: (payload: Record<string, unknown>) => {
      lastOp = 'update';
      calls.update = payload;
      return chain;
    },
    eq: (column: string, value: unknown) => {
      calls.eq = [column, value];
      return chain;
    },
    neq: () => chain,
    select: () => {
      if (calls.update) lastOp = 'update';
      return chain;
    },
    maybeSingle: () =>
      Promise.resolve(
        lastOp === 'select' && selectResult !== undefined
          ? selectResult
          : result
      ),
  };
  return {
    calls,
    supabase: { from: () => chain } as unknown as SupabaseClient,
  };
}

describe('MyCover policy webhook handlers', () => {
  it('ignores policy.expired payloads without a policy identifier', async () => {
    const supabase = { from: vi.fn() } as unknown as SupabaseClient;

    await handlePolicyExpired(supabase, {});

    expect(supabase.from).not.toHaveBeenCalled();
  });

  function makeExpireChain(result: { data: unknown; error: unknown }) {
    const calls: { update?: Record<string, unknown>; eq?: [string, unknown] } =
      {};
    const chain = {
      update: (payload: Record<string, unknown>) => {
        calls.update = payload;
        return chain;
      },
      eq: (column: string, value: unknown) => {
        calls.eq = [column, value];
        return chain;
      },
      select: () => chain,
      maybeSingle: () => Promise.resolve(result),
    };
    return {
      calls,
      supabase: { from: () => chain } as unknown as SupabaseClient,
    };
  }

  it('expires the matching policy by mycover_policy_id', async () => {
    const { supabase, calls } = makeExpireChain({
      data: { id: 'pol-row-1' },
      error: null,
    });

    await handlePolicyExpired(supabase, { policy_id: 'pol-1' });

    expect(calls.update).toMatchObject({ status: 'expired' });
    expect(calls.eq).toEqual(['mycover_policy_id', 'pol-1']);
  });

  it('warns (without throwing) when no stored policy matched', async () => {
    const warnSpy = vi
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);
    const { supabase } = makeExpireChain({ data: null, error: null });

    await handlePolicyExpired(supabase, { policy_id: 'unknown-pol' });

    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('matched no stored policy'),
      'unknown-pol'
    );
    warnSpy.mockRestore();
  });

  it('rethrows a Supabase error from the expire update', async () => {
    const { supabase } = makeExpireChain({
      data: null,
      error: { message: 'db down' },
    });

    await expect(
      handlePolicyExpired(supabase, { policy_id: 'pol-1' })
    ).rejects.toMatchObject({ message: 'db down' });
  });

  describe('handlePolicyPurchased', () => {
    it('activates the matched policy by mycover_policy_id', async () => {
      const { supabase, calls } = makePolicyChain({
        data: { id: 'row-1', order_id: 'order-1' },
        error: null,
      });

      await handlePolicyPurchased(
        supabase,
        { policy_id: 'pol-1', policy_number: 'MC-9' },
        'policy.activated'
      );

      expect(calls.update).toMatchObject({
        status: 'active',
        expiry_reminder_sent_at: null,
      });
      expect(calls.eq).toEqual(['mycover_policy_id', 'pol-1']);
    });

    it('ignores out-of-order purchase webhooks when policy is already expired', async () => {
      const warnSpy = vi
        .spyOn(console, 'warn')
        .mockImplementation(() => undefined);
      const { supabase, calls } = makePolicyChain(
        { data: { id: 'row-1', order_id: 'order-1' }, error: null },
        {
          data: { status: 'expired', inspection_status: 'completed' },
          error: null,
        }
      );

      await handlePolicyPurchased(
        supabase,
        {
          policy_id: 'pol-1',
          policy_number: 'MC-9',
          expiration_date: '2028-06-30',
        },
        'purchase.successful'
      );

      expect(calls.update).toBeUndefined();
      warnSpy.mockRestore();
    });

    it('records expired status instead of active when purchase payload has a past expiry date', async () => {
      const { supabase, calls } = makePolicyChain(
        { data: { id: 'row-1', order_id: 'order-1' }, error: null },
        {
          data: { status: 'processing', inspection_status: 'completed' },
          error: null,
        }
      );

      await handlePolicyPurchased(
        supabase,
        {
          policy_id: 'pol-1',
          policy_number: 'MC-9',
          expiration_date: '2024-01-01T00:00:00.000Z',
        },
        'policy.activated'
      );

      expect(calls.update).toMatchObject({ status: 'expired' });
      expect(calls.update).not.toHaveProperty('expiry_reminder_sent_at');
    });

    it('throws when the purchase webhook matches no stored policy', async () => {
      const { supabase } = makePolicyChain({ data: null, error: null });

      await expect(
        handlePolicyPurchased(
          supabase,
          { policy_id: 'pol-x' },
          'policy.activated'
        )
      ).rejects.toThrow(/did not match a stored policy/);
    });

    it('rethrows a Supabase error', async () => {
      const { supabase } = makePolicyChain({
        data: null,
        error: { message: 'db down' },
      });

      await expect(
        handlePolicyPurchased(
          supabase,
          { policy_id: 'pol-1' },
          'policy.activated'
        )
      ).rejects.toMatchObject({ message: 'db down' });
    });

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

  describe('handlePolicyRenewed', () => {
    it('renews the matched policy by its stored policy id', async () => {
      const { supabase, calls } = makePolicyChain({
        data: { id: 'row-1', order_id: 'order-1' },
        error: null,
      });

      await handlePolicyRenewed(
        supabase,
        { policy_id: 'pol-1', expiration_date: '2027-06-30' },
        'policy.renewed',
        'cfg-secret'
      );

      expect(calls.update).toMatchObject({
        status: 'active',
        expiry_reminder_sent_at: null,
      });
      expect(calls.eq).toEqual(['mycover_policy_id', 'pol-1']);
    });

    it('marks stale renewal with past expiry date as expired without clearing reminder timestamp', async () => {
      const { supabase, calls } = makePolicyChain(
        { data: { id: 'row-1', order_id: 'order-1' }, error: null },
        {
          data: { status: 'active', inspection_status: 'completed' },
          error: null,
        }
      );

      await handlePolicyRenewed(
        supabase,
        { policy_id: 'pol-1', expiration_date: '2024-01-01T00:00:00.000Z' },
        'policy.renewed',
        'cfg-secret'
      );

      expect(calls.update).toMatchObject({ status: 'expired' });
      expect(calls.update).not.toHaveProperty('expiry_reminder_sent_at');
    });

    it('ignores renewal webhooks when policy is already cancelled', async () => {
      const warnSpy = vi
        .spyOn(console, 'warn')
        .mockImplementation(() => undefined);

      const { supabase, calls } = makePolicyChain(
        { data: { id: 'row-1', order_id: 'order-1' }, error: null },
        {
          data: { status: 'cancelled', inspection_status: 'completed' },
          error: null,
        }
      );

      await handlePolicyRenewed(
        supabase,
        { policy_id: 'pol-1', expiration_date: '2028-06-30' },
        'purchase.renewed',
        'cfg-secret'
      );

      expect(calls.update).toBeUndefined();
      warnSpy.mockRestore();
    });

    it('ignores non-advancing renewals on expired policies', async () => {
      const warnSpy = vi
        .spyOn(console, 'warn')
        .mockImplementation(() => undefined);

      for (const expiry of [
        '2024-01-01T00:00:00.000Z',
        '2028-06-01T00:00:00.000Z',
      ]) {
        const { supabase, calls } = makePolicyChain(
          { data: { id: 'row-1', order_id: 'order-1' }, error: null },
          {
            data: {
              status: 'expired',
              inspection_status: 'completed',
              policy_expiry_date: '2028-06-01T00:00:00.000Z',
            },
            error: null,
          }
        );

        await handlePolicyRenewed(
          supabase,
          { policy_id: 'pol-1', expiration_date: expiry },
          'purchase.renewed',
          'cfg-secret'
        );

        expect(calls.update).toBeUndefined();
      }
      warnSpy.mockRestore();
    });

    it('reactivates an expired policy when renewal carries a strictly advancing future expiry', async () => {
      const { supabase, calls } = makePolicyChain(
        { data: { id: 'row-1', order_id: 'order-1' }, error: null },
        {
          data: {
            status: 'expired',
            inspection_status: 'completed',
            policy_expiry_date: '2025-01-01T00:00:00.000Z',
          },
          error: null,
        }
      );

      await handlePolicyRenewed(
        supabase,
        { policy_id: 'pol-1', expiration_date: '2029-06-30T00:00:00.000Z' },
        'policy.renewed',
        'cfg-secret'
      );

      expect(calls.update).toMatchObject({
        status: 'active',
        policy_expiry_date: '2029-06-30T00:00:00.000Z',
        expiry_reminder_sent_at: null,
      });
    });

    it('throws when the renewal matches no stored policy or identifier', async () => {
      const { supabase } = makePolicyChain({ data: null, error: null });

      await expect(
        handlePolicyRenewed(supabase, {}, 'policy.renewed', '')
      ).rejects.toThrow(/missing stored policy or purchase identifier/);
    });
  });

  describe('handlePolicyUpdated', () => {
    it('applies certificate / policy detail updates when expiry changed', async () => {
      const { supabase, calls } = makePolicyChain(
        {
          data: { id: 'row-1', order_id: 'order-1' },
          error: null,
        },
        {
          data: {
            status: 'active',
            inspection_link: null,
            inspection_status: 'completed',
            policy_expiry_date: '2027-06-01T00:00:00+00:00',
          },
          error: null,
        }
      );

      await handlePolicyUpdated(supabase, {
        policy_id: 'pol-1',
        certificate_url: 'https://mycover.ai/cert.pdf',
        expiration_date: '2028-01-01T00:00:00Z',
      });

      expect(calls.update).toMatchObject({
        certificate_url: 'https://mycover.ai/cert.pdf',
        policy_expiry_date: '2028-01-01T00:00:00Z',
        expiry_reminder_sent_at: null,
      });
    });

    it('preserves expiry_reminder_sent_at when policy.updated replays the same expiry', async () => {
      const { supabase, calls } = makePolicyChain(
        {
          data: { id: 'row-1', order_id: 'order-1' },
          error: null,
        },
        {
          data: {
            status: 'active',
            inspection_link: null,
            inspection_status: 'completed',
            policy_expiry_date: '2028-01-01T00:00:00+00:00',
          },
          error: null,
        }
      );

      await handlePolicyUpdated(supabase, {
        policy_id: 'pol-1',
        certificate_url: 'https://mycover.ai/cert-v2.pdf',
        expiration_date: '2028-01-01T00:00:00Z',
      });

      expect(calls.update).toMatchObject({
        certificate_url: 'https://mycover.ai/cert-v2.pdf',
        policy_expiry_date: '2028-01-01T00:00:00Z',
      });
      expect(calls.update).not.toHaveProperty('expiry_reminder_sent_at');
    });

    it('does not clear expiry_reminder_sent_at on terminal or past-expiry policy.updated events', async () => {
      for (const scenario of [
        {
          status: 'expired',
          expiration_date: '2028-06-01T00:00:00Z',
        },
        {
          status: 'cancelled',
          expiration_date: '2028-06-01T00:00:00Z',
        },
        {
          status: 'active',
          expiration_date: '2024-01-01T00:00:00Z',
        },
      ]) {
        const { supabase, calls } = makePolicyChain(
          { data: { id: 'row-1', order_id: 'order-1' }, error: null },
          {
            data: {
              status: scenario.status,
              inspection_link: null,
              inspection_status: 'completed',
              policy_expiry_date: '2026-06-01T00:00:00Z',
            },
            error: null,
          }
        );

        await handlePolicyUpdated(supabase, {
          policy_id: 'pol-1',
          expiration_date: scenario.expiration_date,
        });

        expect(calls.update).not.toHaveProperty('expiry_reminder_sent_at');
      }
    });

    it('is a no-op when no policy identifier is present', async () => {
      const supabase = { from: vi.fn() } as unknown as SupabaseClient;

      await handlePolicyUpdated(supabase, {});

      expect(supabase.from).not.toHaveBeenCalled();
    });

    it('rethrows a Supabase error', async () => {
      const { supabase } = makePolicyChain({
        data: null,
        error: { message: 'db down' },
      });

      await expect(
        handlePolicyUpdated(supabase, { policy_id: 'pol-1' })
      ).rejects.toMatchObject({ message: 'db down' });
    });
  });

  describe('handlePolicyPurchaseFailed', () => {
    it('marks only processing policies as failed with failure_reason', async () => {
      const calls: {
        update?: Record<string, unknown>;
        eqCalls: [string, unknown][];
      } = { eqCalls: [] };
      const chain = {
        update: (payload: Record<string, unknown>) => {
          calls.update = payload;
          return chain;
        },
        eq: (column: string, value: unknown) => {
          calls.eqCalls.push([column, value]);
          return chain;
        },
        select: () => chain,
        maybeSingle: () =>
          Promise.resolve({ data: { id: 'row-1' }, error: null }),
      };
      const supabase = { from: () => chain } as unknown as SupabaseClient;

      await handlePolicyPurchaseFailed(supabase, {
        reference_id: 'baci-act-1',
        failure_reason: 'Invalid serial number',
      });

      expect(calls.eqCalls).toEqual([
        ['mycover_reference_id', 'baci-act-1'],
        ['status', 'processing'],
      ]);
      expect(calls.update).toMatchObject({
        status: 'failed',
        activation_failure_reason: 'Invalid serial number',
      });
    });
  });
});
