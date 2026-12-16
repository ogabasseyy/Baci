// @vitest-environment node

import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runAssuranceLifecycleSweep } from './assurance-lifecycle-cron';

const mockSyncClaims = vi.fn();
const mockGetSnapshot = vi.fn();
const mockResolveContext = vi.fn();
const mockSendActivation = vi.fn();
const mockSendInspection = vi.fn();
const mockSendExpiry = vi.fn();

vi.mock('./insurance-claim-sync-runner', () => ({
  syncClaimsWithClient: (...args: unknown[]) => mockSyncClaims(...args),
}));

vi.mock('./assurance-lifecycle-query', () => ({
  getMerchantAssuranceLifecycleSnapshot: (...args: unknown[]) =>
    mockGetSnapshot(...args),
}));

vi.mock('./assurance-lifecycle-notifications', () => ({
  resolveMerchantAssuranceContext: (...args: unknown[]) =>
    mockResolveContext(...args),
  sendActivationReminder: (...args: unknown[]) => mockSendActivation(...args),
  sendInspectionStatusNotification: (...args: unknown[]) =>
    mockSendInspection(...args),
  sendTargetedExpiryReminder: (...args: unknown[]) => mockSendExpiry(...args),
}));

vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

describe('runAssuranceLifecycleSweep', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSyncClaims.mockResolvedValue({ success: true, updated: 2 });
    mockResolveContext.mockResolvedValue({
      merchantId: 'merch-1',
      merchantName: 'Ogabassey',
      assuranceUrl: 'https://ogabassey.com/account/assurance',
    });
    mockSendActivation.mockResolvedValue({ sent: true });
    mockSendInspection.mockResolvedValue({ sent: true });
    mockSendExpiry.mockResolvedValue({ sent: true });
  });

  it('expires overdue policies and dispatches activation, inspection, and expiry reminders', async () => {
    const now = new Date('2026-12-16T08:00:00Z');
    mockGetSnapshot.mockResolvedValue({
      kpis: {},
      rows: [
        {
          stage: 'needs_activation',
          orderId: 'ord-1',
          orderItemId: 'item-1',
          orderNumber: 'ORD-1',
          customerId: 'cust-1',
          customerEmail: 'a@example.com',
          customerName: 'Ada',
          deviceLabel: 'iPhone 16',
          daysSinceDelivery: 3,
        },
        {
          stage: 'pending_inspection',
          policyId: 'pol-1',
          orderId: 'ord-2',
          customerId: 'cust-2',
          customerEmail: 'b@example.com',
          customerName: 'Bola',
          policyNumber: 'MCA-1',
          policyStatus: 'active',
          deviceLabel: 'Pixel 9',
          inspectionStatus: 'pending',
          inspectionLink: 'https://inspect.mycover.ai/1',
          daysSinceDelivery: 5,
        },
        {
          stage: 'expiring_soon',
          policyId: 'pol-2',
          orderId: null,
          customerId: 'cust-3',
          customerEmail: 'c@example.com',
          customerName: 'Chidi',
          policyNumber: 'MCA-2',
          policyStatus: 'active',
          deviceLabel: 'MacBook',
          policyExpiryDate: '2026-12-20T00:00:00Z',
          daysRemaining: 4,
        },
      ],
    });

    const supabase = {
      from: vi.fn((table: string) => {
        if (table === 'order_insurance_policies') {
          return {
            update: () => ({
              eq: () => ({
                lt: () => ({
                  select: () =>
                    Promise.resolve({ data: [{ id: 'exp-1' }], error: null }),
                }),
              }),
            }),
            select: () => ({
              order: () => ({
                range: () =>
                  Promise.resolve({
                    data: [{ id: 'p1', merchant_id: 'merch-1' }],
                    error: null,
                  }),
              }),
            }),
          };
        }
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                order: () => ({
                  range: () => Promise.resolve({ data: [], error: null }),
                }),
              }),
            }),
          }),
        };
      }),
    } as unknown as SupabaseClient;

    const summary = await runAssuranceLifecycleSweep(supabase, now);

    expect(summary).toEqual({
      claimsUpdated: 2,
      policiesExpired: 1,
      merchantsScanned: 1,
      activationRemindersSent: 1,
      inspectionRemindersSent: 1,
      expiryRemindersSent: 1,
    });
    expect(mockSendActivation).toHaveBeenCalledWith(
      expect.objectContaining({ cadence: 'day_2', customerId: 'cust-1' })
    );
    expect(mockSendInspection).toHaveBeenCalledWith(
      expect.objectContaining({
        cadenceKey: 'd5',
        mode: 'pending',
        customerId: 'cust-2',
      })
    );
    expect(mockSendExpiry).toHaveBeenCalledWith(
      expect.objectContaining({ cadence: 'd7', customerId: 'cust-3' })
    );
  });

  it('paginates merchant discovery past a full 1000-row page', async () => {
    const now = new Date('2026-12-16T08:00:00Z');
    mockGetSnapshot.mockResolvedValue({ kpis: {}, rows: [] });
    const firstPage = Array.from({ length: 1000 }, (_, i) => ({
      id: `p-${i}`,
      merchant_id: 'merch-1',
    }));

    const supabase = {
      from: vi.fn((table: string) => {
        if (table === 'order_insurance_policies') {
          return {
            update: () => ({
              eq: () => ({
                lt: () => ({
                  select: () => Promise.resolve({ data: [], error: null }),
                }),
              }),
            }),
            select: () => ({
              order: () => ({
                range: (from: number) =>
                  Promise.resolve({
                    data:
                      from === 0
                        ? firstPage
                        : [{ id: 'p-1000', merchant_id: 'merch-2' }],
                    error: null,
                  }),
              }),
            }),
          };
        }
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                order: () => ({
                  range: () => Promise.resolve({ data: [], error: null }),
                }),
              }),
            }),
          }),
        };
      }),
    } as unknown as SupabaseClient;

    const summary = await runAssuranceLifecycleSweep(supabase, now);
    expect(summary.merchantsScanned).toBe(2);
    expect(mockGetSnapshot).toHaveBeenCalledWith(supabase, 'merch-2', now);
  });

  it('sends expiry reminders for active policies even when in another stage, and skips terminal policies', async () => {
    const now = new Date('2026-12-16T08:00:00Z');
    mockGetSnapshot.mockResolvedValue({
      kpis: {},
      rows: [
        {
          stage: 'pending_inspection',
          policyId: 'pol-active-both',
          orderId: 'ord-10',
          customerId: 'cust-10',
          customerEmail: 'both@example.com',
          customerName: 'Tolu',
          policyNumber: 'MCA-BOTH',
          policyStatus: 'active',
          deviceLabel: 'iPhone 15 Pro',
          inspectionStatus: 'pending',
          inspectionLink: 'https://inspect.mycover.ai/both',
          daysSinceDelivery: 3,
          policyExpiryDate: '2026-12-28T00:00:00Z',
          daysRemaining: 12,
        },
        {
          stage: 'expired',
          policyId: 'pol-term',
          orderId: 'ord-11',
          customerId: 'cust-11',
          customerEmail: 'term@example.com',
          customerName: 'Dapo',
          policyNumber: 'MCA-TERM',
          policyStatus: 'expired',
          deviceLabel: 'Galaxy S23',
          inspectionStatus: 'failed',
          inspectionLink: 'https://inspect.mycover.ai/term',
          daysSinceDelivery: 40,
          policyExpiryDate: '2026-12-20T00:00:00Z',
          daysRemaining: 4,
        },
      ],
    });

    const supabase = {
      from: vi.fn((table: string) => {
        if (table === 'order_insurance_policies') {
          return {
            update: () => ({
              eq: () => ({
                lt: () => ({
                  select: () => Promise.resolve({ data: [], error: null }),
                }),
              }),
            }),
            select: () => ({
              order: () => ({
                range: () =>
                  Promise.resolve({
                    data: [{ id: 'p1', merchant_id: 'merch-1' }],
                    error: null,
                  }),
              }),
            }),
          };
        }
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                order: () => ({
                  range: () => Promise.resolve({ data: [], error: null }),
                }),
              }),
            }),
          }),
        };
      }),
    } as unknown as SupabaseClient;

    const summary = await runAssuranceLifecycleSweep(supabase, now);

    expect(summary.inspectionRemindersSent).toBe(1);
    expect(summary.expiryRemindersSent).toBe(1);
    expect(mockSendExpiry).toHaveBeenCalledTimes(1);
    expect(mockSendExpiry).toHaveBeenCalledWith(
      expect.objectContaining({
        policyId: 'pol-active-both',
        cadence: 'd30',
        customerId: 'cust-10',
      })
    );
  });
});
