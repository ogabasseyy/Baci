// @vitest-environment node

import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockSendEmail = vi.fn();
const mockNotifyCustomer = vi.fn();

vi.mock('@/lib/zeptomail', () => ({
  sendEmail: (...args: unknown[]) => mockSendEmail(...args),
}));

vi.mock('@/lib/expo-push', () => ({
  notifyCustomer: (...args: unknown[]) => mockNotifyCustomer(...args),
}));

vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

import { notifyLegacyPolicyholders } from './insurance-legacy-notify';

interface LegacyCandidateRow {
  id: string;
  customer_id: string | null;
  customer_name: string | null;
  customer_email: string | null;
  mycover_policy_number: string | null;
  policy_expiry_date: string | null;
  items_insured: Record<string, unknown>;
}

function makeLegacyNotifySupabaseMock(options: {
  candidates: LegacyCandidateRow[];
  customers?: Array<{ id: string; user_id: string | null }>;
  onClaim?: (
    id: string,
    eqCalls: [string, unknown][],
    orCalls: string[]
  ) => boolean;
  stampedIds?: string[];
  releasedPatches?: Array<{
    id: string;
    patch: { legacy_linked_notified_at: string | null };
  }>;
}): SupabaseClient {
  return {
    from: vi.fn((table: string) => {
      if (table === 'order_insurance_policies') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  is: () => ({
                    not: () => ({
                      or: () => ({
                        order: () => ({
                          order: () => ({
                            limit: async (limitCount: number) => {
                              expect(limitCount).toBe(50);
                              return { data: options.candidates, error: null };
                            },
                          }),
                        }),
                      }),
                    }),
                  }),
                }),
              }),
            }),
          }),
          update: (patch: { legacy_linked_notified_at: string | null }) => {
            const eqCalls: [string, unknown][] = [];
            const orCalls: string[] = [];
            const isRelease = patch.legacy_linked_notified_at === null;

            const releaseChain = {
              eq: (col: string, val: unknown) => {
                eqCalls.push([col, val]);
                if (col === 'legacy_linked_notified_at') {
                  const rowId = String(
                    eqCalls.find(([c]) => c === 'id')?.[1] ?? ''
                  );
                  options.releasedPatches?.push({ id: rowId, patch });
                  return Promise.resolve({ error: null });
                }
                return releaseChain;
              },
            };

            if (isRelease) {
              return releaseChain;
            }

            const claimChain = {
              eq: (col: string, val: unknown) => {
                eqCalls.push([col, val]);
                return claimChain;
              },
              or: (expr: string) => {
                orCalls.push(expr);
                return claimChain;
              },
              is: () => ({
                select: () => ({
                  maybeSingle: async () => {
                    const rowId = String(
                      eqCalls.find(([c]) => c === 'id')?.[1] ?? ''
                    );
                    const allowed = options.onClaim
                      ? options.onClaim(rowId, eqCalls, orCalls)
                      : true;
                    if (allowed) {
                      options.stampedIds?.push(rowId);
                    }
                    return {
                      data: allowed ? { id: rowId } : null,
                      error: null,
                    };
                  },
                }),
              }),
            };
            return claimChain;
          },
        };
      }
      return {
        select: () => ({
          eq: () => ({
            in: async () => ({
              data: options.customers ?? [],
              error: null,
            }),
          }),
        }),
      };
    }),
  } as unknown as SupabaseClient;
}

describe('insurance-legacy-notify service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('emails + pushes unnotified active legacy policyholders and re-validates status/source/expiry in claim', async () => {
    const stampedIds: string[] = [];
    const seenEqs: [string, unknown][] = [];
    const seenOrs: string[] = [];
    mockSendEmail.mockResolvedValue({ success: true });
    mockNotifyCustomer.mockResolvedValue({ sent: 1, failed: 0, errors: [] });

    const supabase = makeLegacyNotifySupabaseMock({
      candidates: [
        {
          id: 'pol-row-1',
          customer_id: 'cust-1',
          customer_name: 'Ada Okafor',
          customer_email: 'ada@example.com',
          mycover_policy_number: 'MCA-LEG-1',
          policy_expiry_date: '2027-09-01T00:00:00Z',
          items_insured: { product_name: 'iPhone 15' },
        },
      ],
      customers: [{ id: 'cust-1', user_id: 'user-ada' }],
      stampedIds,
      onClaim: (_id, eqCalls, orCalls) => {
        seenEqs.push(...eqCalls);
        seenOrs.push(...orCalls);
        return true;
      },
    });

    const summary = await notifyLegacyPolicyholders({
      supabase,
      merchantId: 'merch-1',
      storeUrl: 'https://ogabassey.com',
      merchantName: 'Ogabassey',
      supportEmail: 'support@ogabassey.com',
    });

    expect(summary).toEqual({
      candidates: 1,
      emailed: 1,
      pushed: 1,
      failed: 0,
    });
    expect(seenEqs).toContainEqual(['status', 'active']);
    expect(seenEqs).toContainEqual(['source', 'mycover_import']);
    expect(seenOrs[0]).toMatch(
      /^policy_expiry_date\.is\.null,policy_expiry_date\.gt\./
    );
    expect(mockSendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'ada@example.com',
        merchantId: 'merch-1',
      })
    );
    expect(mockNotifyCustomer).toHaveBeenCalledWith(
      'user-ada',
      'Your Ogabassey Assurance is Active',
      expect.stringContaining('MCA-LEG-1'),
      expect.objectContaining({ screen: 'assurance' }),
      'orders',
      { merchantId: 'merch-1' }
    );
    expect(stampedIds).toEqual(['pol-row-1']);
  });

  it('skips rows whose claim fails because policy became expired/cancelled between fetch and claim', async () => {
    const releasedPatches: Array<{
      id: string;
      patch: { legacy_linked_notified_at: string | null };
    }> = [];
    mockSendEmail.mockResolvedValue({ success: true });

    const supabase = makeLegacyNotifySupabaseMock({
      candidates: [
        {
          id: 'pol-expired-raced',
          customer_id: 'cust-1',
          customer_name: 'Ada',
          customer_email: 'ada@example.com',
          mycover_policy_number: 'MCA-EXP',
          policy_expiry_date: '2027-09-01T00:00:00Z',
          items_insured: { product_name: 'iPhone 15' },
        },
        {
          id: 'pol-valid',
          customer_id: null,
          customer_name: 'Bola',
          customer_email: 'bola@example.com',
          mycover_policy_number: 'MCA-OK',
          policy_expiry_date: '2027-09-01T00:00:00Z',
          items_insured: { product_name: 'iPhone 16' },
        },
      ],
      releasedPatches,
      onClaim: (id) => id === 'pol-valid',
    });

    const summary = await notifyLegacyPolicyholders({
      supabase,
      merchantId: 'merch-1',
      storeUrl: 'https://ogabassey.com',
      merchantName: 'Ogabassey',
    });

    expect(summary).toEqual({
      candidates: 2,
      emailed: 1,
      pushed: 0,
      failed: 0,
    });
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
    expect(mockSendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'bola@example.com' })
    );
    expect(releasedPatches).toEqual([]);
  });

  it('releases claim when sendEmail returns failure or throws so the customer can be retried', async () => {
    const releasedPatches: Array<{
      id: string;
      patch: { legacy_linked_notified_at: string | null };
    }> = [];
    mockSendEmail
      .mockResolvedValueOnce({ success: false })
      .mockRejectedValueOnce(new Error('SMTP timeout'));

    const supabase = makeLegacyNotifySupabaseMock({
      candidates: [
        {
          id: 'pol-email-fails',
          customer_id: null,
          customer_name: 'Bola',
          customer_email: 'bola@example.com',
          mycover_policy_number: 'MCA-2',
          policy_expiry_date: '2027-09-01T00:00:00Z',
          items_insured: { product_name: 'iPhone 16' },
        },
        {
          id: 'pol-throws',
          customer_id: null,
          customer_name: 'Chidi',
          customer_email: 'chidi@example.com',
          mycover_policy_number: 'MCA-3',
          policy_expiry_date: '2027-09-01T00:00:00Z',
          items_insured: { product_name: 'MacBook Air' },
        },
      ],
      releasedPatches,
    });

    const summary = await notifyLegacyPolicyholders({
      supabase,
      merchantId: 'merch-1',
      storeUrl: 'https://ogabassey.com',
      merchantName: 'Ogabassey',
    });

    expect(summary).toEqual({
      candidates: 2,
      emailed: 0,
      pushed: 0,
      failed: 2,
    });
    expect(releasedPatches).toEqual([
      { id: 'pol-email-fails', patch: { legacy_linked_notified_at: null } },
      { id: 'pol-throws', patch: { legacy_linked_notified_at: null } },
    ]);
  });
});
