// @vitest-environment node

import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { syncClaimsWithClient } from './insurance-claim-sync-runner';

const mockCreateMyCoverClient = vi.fn();

vi.mock('@/lib/mycover', () => ({
  createMyCoverClient: (...args: unknown[]) => mockCreateMyCoverClient(...args),
}));

vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

describe('syncClaimsWithClient', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns failure when MyCover client config is missing', async () => {
    mockCreateMyCoverClient.mockReturnValue(null);
    const supabase = {} as SupabaseClient;

    const res = await syncClaimsWithClient(supabase);
    expect(res).toEqual({
      success: false,
      message: 'MyCover client config missing',
    });
  });

  it('updates changed claims, treats settled payment status as paid, and skips unchanged claims', async () => {
    const updateCalls: Array<{ id: string; patch: Record<string, unknown> }> =
      [];
    mockCreateMyCoverClient.mockReturnValue({
      getClaims: vi.fn().mockResolvedValue({
        claims: [
          {
            id: 'clm-1',
            policy_id: 'mc-pol-1',
            status: 'Approved',
            payment_status: 'settled',
            comment: 'Paid out',
          },
          {
            id: 'clm-2',
            policy_id: 'mc-pol-2',
            status: 'Offer sent',
          },
        ],
      }),
    });

    const supabase = {
      from: vi.fn(() => ({
        select: () => ({
          eq: (_col: string, val: string) => ({
            single: () =>
              Promise.resolve({
                data:
                  val === 'mc-pol-1'
                    ? {
                        id: 'row-1',
                        status: 'active',
                        claim_status: 'approved',
                        claim_stage: 'Approved',
                        claim_progress: null,
                        claim_comment: null,
                        claim_id: 'clm-1',
                      }
                    : {
                        id: 'row-2',
                        status: 'active',
                        claim_status: 'offer_sent',
                        claim_stage: 'Offer sent',
                        claim_progress: null,
                        claim_comment: null,
                        claim_id: 'clm-2',
                      },
                error: null,
              }),
          }),
        }),
        update: (patch: Record<string, unknown>) => ({
          eq: (_col: string, id: string) => {
            updateCalls.push({ id, patch });
            return Promise.resolve({ error: null });
          },
        }),
      })),
    } as unknown as SupabaseClient;

    const res = await syncClaimsWithClient(supabase);
    expect(res).toEqual({ success: true, updated: 1 });
    expect(updateCalls).toHaveLength(1);
    expect(updateCalls[0]).toMatchObject({
      id: 'row-1',
      patch: {
        claim_status: 'paid',
        claim_stage: 'Paid',
        claim_comment: 'Paid out',
        claim_id: 'clm-1',
      },
    });
  });

  it('catches MyCover API errors and returns failure cleanly', async () => {
    mockCreateMyCoverClient.mockReturnValue({
      getClaims: vi.fn().mockRejectedValue(new Error('MyCover unavailable')),
    });
    const supabase = {} as SupabaseClient;

    const res = await syncClaimsWithClient(supabase);
    expect(res).toEqual({
      success: false,
      error: 'MyCover unavailable',
    });
  });
});
