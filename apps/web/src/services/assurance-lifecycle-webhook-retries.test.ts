// @vitest-environment node

import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MerchantAssuranceContext } from './assurance-lifecycle-delivery';
import {
  MAX_RETRIES_PER_SWEEP,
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
  eventPages: Record<string, unknown>[][],
  policyRows: Record<string, unknown>[]
) {
  let capturedOr = '';
  let capturedPolicyMerchantId: string | undefined;
  const finalizedUpdates: { id: string; status: string }[] = [];
  let pageIdx = 0;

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
                        order: () => ({
                          range: () =>
                            Promise.resolve({
                              data: eventPages[pageIdx++] ?? [],
                              error: null,
                            }),
                        }),
                      }),
                    };
                  },
                }),
              }),
            }),
          }),
          update: (patch: Record<string, unknown>) => ({
            eq: (_col: string, id: string) => {
              finalizedUpdates.push({ id, status: String(patch.status) });
              return Promise.resolve({ error: null });
            },
          }),
        };
      }
      return {
        select: () => ({
          eq: (col: string, val: string) => {
            if (col === 'merchant_id') capturedPolicyMerchantId = val;
            return {
              in: (_inCol: string, ids: string[]) =>
                Promise.resolve({
                  data: policyRows.filter(
                    (p) => p.merchant_id === val && ids.includes(String(p.id))
                  ),
                  error: null,
                }),
            };
          },
        }),
      };
    }),
  } as unknown as SupabaseClient;

  return {
    supabase,
    finalizedUpdates,
    getCapturedOr: () => capturedOr,
    getCapturedPolicyMerchantId: () => capturedPolicyMerchantId,
  };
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

  it('retries claim, issued, and inspection webhook alerts and scopes policy lookup to merchantId', async () => {
    const now = new Date('2026-12-16T12:00:00Z');
    const { supabase, getCapturedOr, getCapturedPolicyMerchantId } =
      makeRetryDb(
        [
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
    expect(getCapturedPolicyMerchantId()).toBe('merch-1');
    expect(getCapturedOr()).toContain(
      'status.eq.failed,and(status.eq.pending,updated_at.lt.'
    );
    expect(mockSendClaim).toHaveBeenCalledWith(
      expect.objectContaining({
        policyId: 'pol-1',
        status: 'offer_sent',
        claimId: 'claim-1',
        retryCount: 2,
      })
    );
    expect(mockSendIssued).toHaveBeenCalledWith(
      expect.objectContaining({ policyId: 'pol-1', retryCount: 1 })
    );
    expect(mockSendInspection).toHaveBeenCalledWith(
      expect.objectContaining({
        policyId: 'pol-1',
        mode: 'completed',
        retryCount: 1,
      })
    );
  });

  it('excludes scheduled d2/d5 and manual retakes, marks exhausted/superseded/cross-merchant events exhausted, and paginates past >100 exhausted rows', async () => {
    const exhaustedPage = Array.from({ length: 200 }, (_, i) => ({
      id: `ev-old-${i}`,
      policy_id: 'pol-1',
      event_type: 'claim_status_notified',
      metadata: {
        status: 'approved',
        stageLabel: 'Approved',
        retryCount: MAX_WEBHOOK_RETRY_ATTEMPTS,
      },
    }));
    const secondPage = [
      {
        id: 'ev-scheduled',
        policy_id: 'pol-1',
        event_type: 'inspection_failed_notified',
        metadata: { mode: 'retake', cadenceKey: 'd2' },
      },
      {
        id: 'ev-manual',
        policy_id: 'pol-1',
        event_type: 'inspection_failed_notified',
        metadata: { mode: 'retake', cadenceKey: 'manual' },
      },
      {
        id: 'ev-foreign',
        policy_id: 'pol-other',
        event_type: 'claim_status_notified',
        metadata: { status: 'paid', stageLabel: 'Paid' },
      },
      {
        id: 'ev-retake-done',
        policy_id: 'pol-1',
        event_type: 'inspection_failed_notified',
        metadata: { mode: 'retake', cadenceKey: 'webhook', eventId: 'evt-1' },
      },
      {
        id: 'ev-live',
        policy_id: 'pol-1',
        event_type: 'policy_issued_notified',
        metadata: { inspectionPending: false },
      },
    ];
    const { supabase, finalizedUpdates } = makeRetryDb(
      [exhaustedPage, secondPage],
      [
        { ...basePolicy, inspection_status: 'completed' },
        { ...basePolicy, id: 'pol-other', merchant_id: 'merch-2' },
      ]
    );

    const count = await retryFailedWebhookLifecycleAlerts(
      supabase,
      'merch-1',
      context
    );

    expect(MAX_RETRIES_PER_SWEEP).toBe(100);
    expect(count).toBe(1);
    expect(mockSendIssued).toHaveBeenCalledTimes(1);
    expect(mockSendClaim).not.toHaveBeenCalled();
    expect(mockSendInspection).not.toHaveBeenCalled();
    expect(
      finalizedUpdates.some(
        (u) => u.id === 'ev-old-0' && u.status === 'exhausted'
      )
    ).toBe(true);
    expect(finalizedUpdates).toEqual(
      expect.arrayContaining([
        { id: 'ev-foreign', status: 'exhausted' },
        { id: 'ev-retake-done', status: 'exhausted' },
      ])
    );
    expect(
      finalizedUpdates.some(
        (u) => u.id === 'ev-scheduled' || u.id === 'ev-manual'
      )
    ).toBe(false);
  });
});
