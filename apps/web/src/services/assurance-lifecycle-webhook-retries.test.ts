// @vitest-environment node

import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MerchantAssuranceContext } from './assurance-lifecycle-delivery';
import {
  MAX_WEBHOOK_RETRY_ATTEMPTS,
  retryFailedWebhookLifecycleAlerts,
} from './assurance-lifecycle-webhook-retries';

const mockSendIssued = vi.fn();
const mockSendInspection = vi.fn();
const mockSendClaim = vi.fn();

vi.mock('./assurance-lifecycle-notifications', () => ({
  sendPolicyIssuedNotification: (...args: unknown[]) => mockSendIssued(...args),
  sendInspectionStatusNotification: (...args: unknown[]) =>
    mockSendInspection(...args),
  sendClaimMilestoneNotification: (...args: unknown[]) =>
    mockSendClaim(...args),
}));

vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

const context: MerchantAssuranceContext = {
  merchantId: 'merch-1',
  merchantName: 'Ogabassey',
  assuranceUrl: 'https://ogabassey.com/account/assurance',
};

function makeRetryDb(
  eventRows: Record<string, unknown>[],
  policyRows: Record<string, unknown>[]
) {
  let capturedOr = '';
  const supabase = {
    from: vi.fn((table: string) => {
      if (table === 'assurance_lifecycle_events') {
        return {
          select: () => ({
            eq: () => ({
              in: () => ({
                not: () => ({
                  or: (expr: string) => {
                    capturedOr = expr;
                    return {
                      order: () => ({
                        limit: () =>
                          Promise.resolve({ data: eventRows, error: null }),
                      }),
                    };
                  },
                }),
              }),
            }),
          }),
        };
      }
      return {
        select: () => ({
          in: () => Promise.resolve({ data: policyRows, error: null }),
        }),
      };
    }),
  } as unknown as SupabaseClient;

  return { supabase, getCapturedOr: () => capturedOr };
}

const basePolicy = {
  id: 'pol-1',
  order_id: 'ord-1',
  merchant_id: 'merch-1',
  customer_id: 'cust-1',
  customer_email: 'buyer@example.com',
  customer_name: 'Ada',
  mycover_policy_number: 'MCA-1',
  policy_expiry_date: '2027-12-01T00:00:00Z',
  certificate_url: 'https://mycover.ai/cert.pdf',
  inspection_status: 'pending',
  inspection_link: 'https://inspect.mycover.ai/1',
  claim_id: 'claim-1',
  claim_stage: 'Offer Sent',
  claim_link: 'https://claim.mycover.ai/1',
  items_insured: { product_name: 'iPhone 16' },
  status: 'active',
};

describe('retryFailedWebhookLifecycleAlerts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSendIssued.mockResolvedValue({ sent: true });
    mockSendInspection.mockResolvedValue({ sent: true });
    mockSendClaim.mockResolvedValue({ sent: true });
  });

  it('retries failed claim, issued, and inspection webhook alerts with incremented retryCount', async () => {
    const now = new Date('2026-12-16T12:00:00Z');
    const { supabase, getCapturedOr } = makeRetryDb(
      [
        {
          id: 'ev-claim',
          policy_id: 'pol-1',
          event_type: 'claim_status_notified',
          metadata: {
            status: 'offer_sent',
            stageLabel: 'Offer Sent',
            comment: 'Accept within 48h',
            claimId: 'claim-1',
            retryCount: 1,
          },
        },
        {
          id: 'ev-issued',
          policy_id: 'pol-1',
          event_type: 'policy_issued_notified',
          metadata: { inspectionPending: true },
        },
        {
          id: 'ev-insp-done',
          policy_id: 'pol-1',
          event_type: 'inspection_completed_notified',
          metadata: { mode: 'completed', cadenceKey: 'webhook' },
        },
      ],
      [basePolicy]
    );

    const count = await retryFailedWebhookLifecycleAlerts(
      supabase,
      'merch-1',
      context,
      now
    );

    expect(count).toBe(3);
    expect(getCapturedOr()).toContain(
      'status.eq.failed,and(status.eq.pending,updated_at.lt.'
    );
    expect(mockSendClaim).toHaveBeenCalledWith(
      expect.objectContaining({
        policyId: 'pol-1',
        status: 'offer_sent',
        stageLabel: 'Offer Sent',
        comment: 'Accept within 48h',
        claimId: 'claim-1',
        retryCount: 2,
      })
    );
    expect(mockSendIssued).toHaveBeenCalledWith(
      expect.objectContaining({
        policyId: 'pol-1',
        inspectionPending: true,
        retryCount: 1,
      })
    );
    expect(mockSendInspection).toHaveBeenCalledWith(
      expect.objectContaining({
        policyId: 'pol-1',
        mode: 'completed',
        cadenceKey: 'webhook',
        retryCount: 1,
      })
    );
  });

  it('skips scheduled d2/d5 retakes, completed inspections, and rows at MAX_WEBHOOK_RETRY_ATTEMPTS', async () => {
    const { supabase } = makeRetryDb(
      [
        {
          id: 'ev-scheduled',
          policy_id: 'pol-1',
          event_type: 'inspection_failed_notified',
          metadata: { mode: 'retake', cadenceKey: 'd2' },
        },
        {
          id: 'ev-maxed',
          policy_id: 'pol-1',
          event_type: 'claim_status_notified',
          metadata: {
            status: 'approved',
            stageLabel: 'Approved',
            retryCount: MAX_WEBHOOK_RETRY_ATTEMPTS,
          },
        },
        {
          id: 'ev-retake-done',
          policy_id: 'pol-1',
          event_type: 'inspection_failed_notified',
          metadata: {
            mode: 'retake',
            cadenceKey: 'webhook',
            eventId: 'evt-1',
          },
        },
      ],
      [{ ...basePolicy, inspection_status: 'completed' }]
    );

    const count = await retryFailedWebhookLifecycleAlerts(
      supabase,
      'merch-1',
      context
    );

    expect(count).toBe(0);
    expect(mockSendClaim).not.toHaveBeenCalled();
    expect(mockSendInspection).not.toHaveBeenCalled();
  });
});
