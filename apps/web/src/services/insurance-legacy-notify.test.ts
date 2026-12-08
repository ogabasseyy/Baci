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

describe('insurance-legacy-notify service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('emails + pushes unnotified active legacy policyholders and atomically stamps legacy_linked_notified_at', async () => {
    const stampedIds: string[] = [];
    mockSendEmail.mockResolvedValue({ success: true });
    mockNotifyCustomer.mockResolvedValue({ sent: 1, failed: 0, errors: [] });

    const supabase = {
      from: vi.fn((table: string) => {
        if (table === 'order_insurance_policies') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  eq: () => ({
                    is: () => ({
                      not: () => ({
                        order: () => ({
                          order: () => ({
                            limit: async (limitCount: number) => {
                              expect(limitCount).toBe(50);
                              return {
                                data: [
                                  {
                                    id: 'pol-row-1',
                                    customer_id: 'cust-1',
                                    customer_name: 'Ada Okafor',
                                    customer_email: 'ada@example.com',
                                    mycover_policy_number: 'MCA-LEG-1',
                                    policy_expiry_date: '2027-09-01T00:00:00Z',
                                    items_insured: {
                                      product_name: 'iPhone 15',
                                    },
                                  },
                                ],
                                error: null,
                              };
                            },
                          }),
                        }),
                      }),
                    }),
                  }),
                }),
              }),
            }),
            update: (patch: { legacy_linked_notified_at: string | null }) => ({
              eq: (_col: string, id: string) => ({
                eq: () => ({
                  is: () => ({
                    select: () => ({
                      maybeSingle: async () => {
                        if (patch.legacy_linked_notified_at) {
                          stampedIds.push(id);
                        }
                        return { data: { id }, error: null };
                      },
                    }),
                  }),
                  eq: async () => ({ error: null }),
                }),
              }),
            }),
          };
        }
        return {
          select: () => ({
            in: async () => ({
              data: [{ id: 'cust-1', user_id: 'user-ada' }],
              error: null,
            }),
          }),
        };
      }),
    } as unknown as SupabaseClient;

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

  it('skips concurrently claimed rows and releases claim if legacy notification email fails', async () => {
    const releasedPatches: Array<{ legacy_linked_notified_at: string | null }> =
      [];
    mockSendEmail.mockResolvedValueOnce({ success: false });

    const supabase = {
      from: vi.fn((table: string) => {
        if (table === 'order_insurance_policies') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  eq: () => ({
                    is: () => ({
                      not: () => ({
                        order: () => ({
                          order: () => ({
                            limit: async () => ({
                              data: [
                                {
                                  id: 'pol-already-claimed',
                                  customer_id: 'cust-1',
                                  customer_name: 'Ada',
                                  customer_email: 'ada@example.com',
                                  mycover_policy_number: 'MCA-1',
                                  policy_expiry_date: '2027-09-01T00:00:00Z',
                                  items_insured: { product_name: 'iPhone 15' },
                                },
                                {
                                  id: 'pol-email-fails',
                                  customer_id: 'cust-2',
                                  customer_name: 'Bola',
                                  customer_email: 'bola@example.com',
                                  mycover_policy_number: 'MCA-2',
                                  policy_expiry_date: '2027-09-01T00:00:00Z',
                                  items_insured: { product_name: 'iPhone 16' },
                                },
                              ],
                              error: null,
                            }),
                          }),
                        }),
                      }),
                    }),
                  }),
                }),
              }),
            }),
            update: (patch: { legacy_linked_notified_at: string | null }) => ({
              eq: (_col: string, id: string) => ({
                eq: () => ({
                  is: () => ({
                    select: () => ({
                      maybeSingle: async () => ({
                        data:
                          id === 'pol-email-fails'
                            ? { id: 'pol-email-fails' }
                            : null,
                        error: null,
                      }),
                    }),
                  }),
                  eq: async () => {
                    releasedPatches.push(patch);
                    return { error: null };
                  },
                }),
              }),
            }),
          };
        }
        return {
          select: () => ({
            in: async () => ({ data: [], error: null }),
          }),
        };
      }),
    } as unknown as SupabaseClient;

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
      failed: 1,
    });
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
    expect(releasedPatches).toEqual([{ legacy_linked_notified_at: null }]);
  });

  it('releases claim when sendEmail throws so the customer can be retried', async () => {
    const releasedPatches: Array<{ legacy_linked_notified_at: string | null }> =
      [];
    mockSendEmail.mockRejectedValueOnce(new Error('SMTP timeout'));

    const supabase = {
      from: vi.fn((table: string) => {
        if (table === 'order_insurance_policies') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  eq: () => ({
                    is: () => ({
                      not: () => ({
                        order: () => ({
                          order: () => ({
                            limit: async () => ({
                              data: [
                                {
                                  id: 'pol-throws',
                                  customer_id: null,
                                  customer_name: 'Chidi',
                                  customer_email: 'chidi@example.com',
                                  mycover_policy_number: 'MCA-3',
                                  policy_expiry_date: '2027-09-01T00:00:00Z',
                                  items_insured: {
                                    product_name: 'MacBook Air',
                                  },
                                },
                              ],
                              error: null,
                            }),
                          }),
                        }),
                      }),
                    }),
                  }),
                }),
              }),
            }),
            update: (patch: { legacy_linked_notified_at: string | null }) => ({
              eq: (_col: string, id: string) => ({
                eq: () => ({
                  is: () => ({
                    select: () => ({
                      maybeSingle: async () => ({ data: { id }, error: null }),
                    }),
                  }),
                  eq: async () => {
                    releasedPatches.push(patch);
                    return { error: null };
                  },
                }),
              }),
            }),
          };
        }
        return {};
      }),
    } as unknown as SupabaseClient;

    const summary = await notifyLegacyPolicyholders({
      supabase,
      merchantId: 'merch-1',
      storeUrl: 'https://ogabassey.com',
      merchantName: 'Ogabassey',
    });

    expect(summary).toEqual({
      candidates: 1,
      emailed: 0,
      pushed: 0,
      failed: 1,
    });
    expect(releasedPatches).toEqual([{ legacy_linked_notified_at: null }]);
  });
});
