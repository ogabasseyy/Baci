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

import { sendExpiringAssuranceReminders } from './insurance-expiry-reminders';
import {
  makeCandidateSelectChain,
  makeClaimReleaseReminderSupabase,
} from './insurance-expiry-reminders.test-support';

describe('insurance-expiry-reminders delivery error handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('skips concurrently claimed rows and releases expiry_reminder_sent_at if email send fails', async () => {
    const releaseUpdates: Array<{
      id: string;
      patch: Record<string, unknown>;
    }> = [];
    const tenDaysFromNow = new Date(
      Date.now() + 10 * 24 * 60 * 60 * 1000
    ).toISOString();

    mockSendEmail.mockResolvedValueOnce({ success: false });

    const supabase = makeClaimReleaseReminderSupabase({
      updates: releaseUpdates,
      canClaim: (id) => id === 'pol-email-fails',
      candidates: [
        {
          id: 'pol-already-claimed',
          customer_id: 'cust-1',
          customer_name: 'Ada',
          customer_email: 'ada@example.com',
          mycover_policy_number: 'MCA-1',
          policy_expiry_date: tenDaysFromNow,
          items_insured: { product_name: 'iPhone 15' },
        },
        {
          id: 'pol-email-fails',
          customer_id: 'cust-2',
          customer_name: 'Tunde',
          customer_email: 'tunde@example.com',
          mycover_policy_number: 'MCA-2',
          policy_expiry_date: tenDaysFromNow,
          items_insured: { product_name: 'MacBook Pro' },
        },
      ],
    });

    const summary = await sendExpiringAssuranceReminders({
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
    expect(releaseUpdates).toEqual([
      {
        id: 'pol-email-fails',
        patch: { expiry_reminder_sent_at: null },
      },
    ]);
  });

  it('releases claim and continues batch when sendEmail throws unexpectedly', async () => {
    const releaseUpdates: Array<{
      id: string;
      patch: Record<string, unknown>;
    }> = [];
    const tenDaysFromNow = new Date(
      Date.now() + 10 * 24 * 60 * 60 * 1000
    ).toISOString();

    mockSendEmail
      .mockRejectedValueOnce(new Error('SMTP timeout'))
      .mockResolvedValueOnce({ success: true });

    const supabase = {
      from: (table: string) => {
        if (table === 'order_insurance_policies') {
          return {
            select: () =>
              makeCandidateSelectChain([
                {
                  id: 'pol-throws',
                  customer_id: null,
                  customer_name: 'Ada',
                  customer_email: 'ada@example.com',
                  mycover_policy_number: 'MCA-ERR',
                  policy_expiry_date: tenDaysFromNow,
                  items_insured: { product_name: 'iPhone 15' },
                },
                {
                  id: 'pol-succeeds',
                  customer_id: null,
                  customer_name: 'Bola',
                  customer_email: 'bola@example.com',
                  mycover_policy_number: 'MCA-OK',
                  policy_expiry_date: tenDaysFromNow,
                  items_insured: { product_name: 'MacBook Pro' },
                },
              ]),
            update: (patch: Record<string, unknown>) => {
              const isRelease = patch.expiry_reminder_sent_at === null;
              let targetId = '';
              if (isRelease) {
                const releaseChain = {
                  eq: (col: string, val: unknown) => {
                    if (col === 'id') targetId = String(val);
                    if (col === 'expiry_reminder_sent_at') {
                      releaseUpdates.push({ id: targetId, patch });
                      return Promise.resolve({ error: null });
                    }
                    return releaseChain;
                  },
                };
                return releaseChain;
              }
              return {
                eq: (_col: string, id: string) => ({
                  eq: () => ({
                    eq: () => ({
                      eq: () => ({
                        gte: () => ({
                          lte: () => ({
                            is: () => ({
                              select: () => ({
                                maybeSingle: async () => ({
                                  data: { id },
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
              };
            },
          };
        }
        return {};
      },
    } as unknown as SupabaseClient;

    const summary = await sendExpiringAssuranceReminders({
      supabase,
      merchantId: 'merch-1',
      storeUrl: 'https://ogabassey.com',
      merchantName: 'Ogabassey',
    });

    expect(summary).toEqual({
      candidates: 2,
      emailed: 1,
      pushed: 0,
      failed: 1,
    });
    expect(mockSendEmail).toHaveBeenCalledTimes(2);
    expect(releaseUpdates).toEqual([
      {
        id: 'pol-throws',
        patch: { expiry_reminder_sent_at: null },
      },
    ]);
  });
});
