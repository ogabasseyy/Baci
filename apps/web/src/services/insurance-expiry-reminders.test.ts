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

import {
  countExpiringAssurancePolicies,
  sendExpiringAssuranceReminders,
} from './insurance-expiry-reminders';

describe('insurance-expiry-reminders service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('counts expiring active policies within 30 days', async () => {
    const supabase = {
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              gte: () => ({
                lte: async () => ({ count: 3, error: null }),
              }),
            }),
          }),
        }),
      }),
    } as unknown as SupabaseClient;

    await expect(
      countExpiringAssurancePolicies(supabase, 'merch-1')
    ).resolves.toBe(3);
  });

  it('emails, pushes, and stamps expiry_reminder_sent_at for unnotified policies expiring soon', async () => {
    const updates: Array<{ id: string; patch: Record<string, unknown> }> = [];
    const tenDaysFromNow = new Date(
      Date.now() + 10 * 24 * 60 * 60 * 1000
    ).toISOString();

    mockSendEmail.mockResolvedValueOnce({ success: true });
    mockNotifyCustomer.mockResolvedValueOnce({ sent: 1, failed: 0 });

    const supabase = {
      from: (table: string) => {
        if (table === 'order_insurance_policies') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  gte: () => ({
                    lte: () => ({
                      is: () => ({
                        limit: async () => ({
                          data: [
                            {
                              id: 'pol-1',
                              customer_id: 'cust-1',
                              customer_name: 'Tunde Bello',
                              customer_email: 'tunde@example.com',
                              mycover_policy_number:
                                'TESTACC/AR/12/2026/HQ/3793',
                              policy_expiry_date: tenDaysFromNow,
                              items_insured: {
                                product_name: 'Samsung Galaxy S24 Ultra',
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
            update: (patch: Record<string, unknown>) => ({
              eq: async (_col: string, id: string) => {
                updates.push({ id, patch });
                return { error: null };
              },
            }),
          };
        }
        return {
          select: () => ({
            eq: () => ({
              in: async () => ({
                data: [{ id: 'cust-1', user_id: 'user-1' }],
                error: null,
              }),
            }),
          }),
        };
      },
    } as unknown as SupabaseClient;

    const summary = await sendExpiringAssuranceReminders({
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
        to: 'tunde@example.com',
        subject:
          'Ogabassey Assurance Expiring Soon (TESTACC/AR/12/2026/HQ/3793)',
      })
    );
    expect(mockNotifyCustomer).toHaveBeenCalledWith(
      'user-1',
      'Ogabassey Assurance Expiring Soon',
      expect.stringContaining('Samsung Galaxy S24 Ultra'),
      expect.objectContaining({
        type: 'assurance_expiring',
        policyId: 'pol-1',
        screen: 'assurance',
      }),
      'orders',
      { merchantId: 'merch-1' }
    );
    expect(updates).toHaveLength(1);
    expect(updates[0].id).toBe('pol-1');
    expect(updates[0].patch.expiry_reminder_sent_at).toEqual(
      expect.any(String)
    );
  });
});
