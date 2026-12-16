// @vitest-environment node

import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { handlePolicyRenewalFailed } from './webhook-renewal-handlers';

function makeWebhookDb(pendingRow: {
  mycover_policy_id: string;
  last_renewal_status: string | null;
  last_renewal_request_id: string | null;
}) {
  const updates: {
    payload: Record<string, unknown>;
    eqs: [string, unknown][];
    nullChecks: string[];
  }[] = [];

  const supabase = {
    from: vi.fn(() => ({
      update: vi.fn((payload: Record<string, unknown>) => {
        const eqs: [string, unknown][] = [];
        const nullChecks: string[] = [];
        const chain = {
          eq: vi.fn((col: string, val: unknown) => {
            eqs.push([col, val]);
            return chain;
          }),
          is: vi.fn((col: string, val: null) => {
            if (val === null) nullChecks.push(col);
            return chain;
          }),
          select: vi.fn(() => chain),
          maybeSingle: vi.fn(async () => {
            updates.push({ payload, eqs, nullChecks });
            const matched =
              eqs.every(([col, val]) => {
                if (col === 'mycover_policy_id')
                  return val === pendingRow.mycover_policy_id;
                if (col === 'last_renewal_status')
                  return val === pendingRow.last_renewal_status;
                if (col === 'last_renewal_request_id')
                  return val === pendingRow.last_renewal_request_id;
                return false;
              }) &&
              nullChecks.every((col) => {
                if (col === 'last_renewal_request_id')
                  return pendingRow.last_renewal_request_id === null;
                return false;
              });
            return { data: matched ? { id: 'pol-1' } : null, error: null };
          }),
        };
        return chain;
      }),
    })),
  } as unknown as SupabaseClient;

  return { supabase, updates };
}

describe('handlePolicyRenewalFailed', () => {
  it('ignores delayed attempt A failure when attempt B with a different request_id is pending', async () => {
    const { supabase, updates } = makeWebhookDb({
      mycover_policy_id: 'mc-pol-1',
      last_renewal_status: 'pending',
      last_renewal_request_id: 'req-B',
    });

    await handlePolicyRenewalFailed(supabase, {
      policy_id: 'mc-pol-1',
      request_id: 'req-A',
    });

    expect(
      updates.some((u) =>
        u.eqs.some(([c, v]) => c === 'last_renewal_request_id' && v === 'req-A')
      )
    ).toBe(true);
    expect(
      updates.some(
        (u) =>
          u.nullChecks.includes('last_renewal_request_id') &&
          u.eqs.some(([c, v]) => c === 'mycover_policy_id' && v === 'mc-pol-1')
      )
    ).toBe(true);
    const barePolicyMatch = updates.find(
      (u) =>
        u.eqs.some(([c]) => c === 'mycover_policy_id') &&
        !u.nullChecks.includes('last_renewal_request_id') &&
        !u.eqs.some(([c]) => c === 'last_renewal_request_id')
    );
    expect(barePolicyMatch).toBeUndefined();
  });

  it('marks matching pending request_id as failed', async () => {
    const { supabase, updates } = makeWebhookDb({
      mycover_policy_id: 'mc-pol-1',
      last_renewal_status: 'pending',
      last_renewal_request_id: 'req-B',
    });

    await handlePolicyRenewalFailed(supabase, {
      policy_id: 'mc-pol-1',
      request_id: 'req-B',
    });

    expect(updates).toHaveLength(1);
    expect(updates[0].payload).toMatchObject({ last_renewal_status: 'failed' });
  });

  it('reconciles an in-flight reserved row when last_renewal_request_id is still null', async () => {
    const { supabase, updates } = makeWebhookDb({
      mycover_policy_id: 'mc-pol-1',
      last_renewal_status: 'pending',
      last_renewal_request_id: null,
    });

    await handlePolicyRenewalFailed(supabase, {
      policy_id: 'mc-pol-1',
      request_id: 'req-inflight',
    });

    expect(updates).toHaveLength(2);
    expect(updates[1].nullChecks).toEqual(['last_renewal_request_id']);
  });

  it('matches by policy_id when webhook omits request_id and reference_id', async () => {
    const { supabase, updates } = makeWebhookDb({
      mycover_policy_id: 'mc-pol-1',
      last_renewal_status: 'pending',
      last_renewal_request_id: 'req-only-pol',
    });

    await handlePolicyRenewalFailed(supabase, { policy_id: 'mc-pol-1' });

    expect(updates).toHaveLength(1);
    expect(updates[0].eqs).toEqual([
      ['mycover_policy_id', 'mc-pol-1'],
      ['last_renewal_status', 'pending'],
    ]);
  });
});
