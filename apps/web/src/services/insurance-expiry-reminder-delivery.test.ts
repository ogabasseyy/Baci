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
  deliverExpiryReminderNotification,
  formatDeviceLabel,
  releaseExpiryReminderClaim,
  resolveWindowBounds,
} from './insurance-expiry-reminder-delivery';

describe('insurance-expiry-reminder-delivery', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('formats device labels and window bounds cleanly', () => {
    expect(formatDeviceLabel({ product_name: ' iPhone 16 ' })).toBe(
      'iPhone 16'
    );
    expect(
      formatDeviceLabel({ device_make: 'Apple', device_model: 'MacBook Pro' })
    ).toBe('Apple MacBook Pro');
    expect(formatDeviceLabel(null)).toBe('Insured Device');

    const { now, cutoffIso } = resolveWindowBounds(7);
    expect(Date.parse(cutoffIso) - now.getTime()).toBe(7 * 24 * 60 * 60 * 1000);
  });

  it('swallows release errors safely so batches never crash', async () => {
    const throwingSupabase = {
      from: () => ({
        update: () => ({
          eq: () => ({
            eq: () => ({
              eq: async () => {
                throw new Error('db reset');
              },
            }),
          }),
        }),
      }),
    } as unknown as SupabaseClient;

    await expect(
      releaseExpiryReminderClaim(throwingSupabase, 'pol-1', 'merch-1', 'ts-1')
    ).resolves.toBeUndefined();
  });

  it('delivers email and push and releases claim on email rejection', async () => {
    const released: unknown[] = [];
    const supabase = {
      from: () => ({
        update: (patch: unknown) => ({
          eq: () => ({
            eq: () => ({
              eq: async () => {
                released.push(patch);
                return { error: null };
              },
            }),
          }),
        }),
      }),
    } as unknown as SupabaseClient;

    mockSendEmail.mockResolvedValueOnce({ success: true });
    mockNotifyCustomer.mockResolvedValueOnce({ sent: 1 });
    await expect(
      deliverExpiryReminderNotification({
        supabase,
        merchantId: 'merch-1',
        merchantName: 'Ogabassey',
        assuranceUrl: 'https://ogabassey.com/account/assurance',
        row: {
          id: 'pol-1',
          customer_id: 'cust-1',
          customer_name: 'Ada',
          customer_email: 'ada@example.com',
          mycover_policy_number: 'MCA-1',
          policy_expiry_date: '2027-01-10T00:00:00Z',
          items_insured: { product_name: 'iPhone 16' },
        },
        email: 'ada@example.com',
        daysRemaining: 5,
        claimTimestamp: 'ts-1',
        userId: 'user-1',
      })
    ).resolves.toEqual({ emailed: true, pushed: true });

    mockSendEmail.mockRejectedValueOnce(new Error('SMTP error'));
    await expect(
      deliverExpiryReminderNotification({
        supabase,
        merchantId: 'merch-1',
        merchantName: 'Ogabassey',
        assuranceUrl: 'https://ogabassey.com/account/assurance',
        row: {
          id: 'pol-2',
          customer_id: null,
          customer_name: 'Bola',
          customer_email: 'bola@example.com',
          mycover_policy_number: 'MCA-2',
          policy_expiry_date: '2027-01-10T00:00:00Z',
          items_insured: {},
        },
        email: 'bola@example.com',
        daysRemaining: 5,
        claimTimestamp: 'ts-2',
      })
    ).resolves.toEqual({ emailed: false, pushed: false });
    expect(released).toEqual([{ expiry_reminder_sent_at: null }]);
  });
});
