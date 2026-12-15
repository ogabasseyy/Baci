import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';

const mockNotify = vi.fn();
vi.mock('@/lib/insurance/notify-activate-protection', () => ({
  maybeNotifyActivateProtection: (...args: unknown[]) => mockNotify(...args),
}));

import {
  handlePolicyRenewed,
  handlePolicyUpdated,
} from './webhook-policy-handlers';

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

describe('MyCover policy renewal and update webhook handlers', () => {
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
        { status: 'expired', expiration_date: '2028-06-01T00:00:00Z' },
        { status: 'cancelled', expiration_date: '2028-06-01T00:00:00Z' },
        { status: 'active', expiration_date: '2024-01-01T00:00:00Z' },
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
});
