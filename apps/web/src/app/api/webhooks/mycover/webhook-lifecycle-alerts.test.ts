// @vitest-environment node

import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  dispatchWebhookClaimAlert,
  dispatchWebhookInspectionAlert,
  dispatchWebhookPolicyIssuedAlert,
} from './webhook-lifecycle-alerts';

const mockResolveContext = vi.fn();
const mockSendIssued = vi.fn();
const mockSendInspection = vi.fn();
const mockSendClaim = vi.fn();
const mockRecordFailedEvent = vi.fn();

vi.mock('@/services/assurance-lifecycle-notifications', () => ({
  resolveMerchantAssuranceContext: (...args: unknown[]) =>
    mockResolveContext(...args),
  sendPolicyIssuedNotification: (...args: unknown[]) => mockSendIssued(...args),
  sendInspectionStatusNotification: (...args: unknown[]) =>
    mockSendInspection(...args),
  sendClaimMilestoneNotification: (...args: unknown[]) =>
    mockSendClaim(...args),
}));

vi.mock('@/services/assurance-lifecycle-events', () => ({
  recordFailedAssuranceLifecycleEvent: (...args: unknown[]) =>
    mockRecordFailedEvent(...args),
}));

vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

describe('webhook-lifecycle-alerts', () => {
  const supabase = { from: vi.fn() } as unknown as SupabaseClient;
  const fullPolicy = {
    id: 'pol-1',
    merchant_id: 'merch-1',
    order_id: 'ord-1',
    customer_id: 'cust-1',
    customer_email: 'buyer@example.com',
    customer_name: 'Ada',
    mycover_policy_number: 'MCA-1',
    policy_expiry_date: '2027-12-01T00:00:00Z',
    certificate_url: 'https://mycover.ai/cert.pdf',
    inspection_status: 'pending',
    inspection_link: 'https://inspect.mycover.ai/1',
    claim_link: 'https://claim.mycover.ai/1',
    items_insured: { product_name: 'iPhone 16' },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockResolveContext.mockResolvedValue({
      merchantId: 'merch-1',
      merchantName: 'Ogabassey',
      assuranceUrl: 'https://ogabassey.com/account/assurance',
    });
    mockSendIssued.mockResolvedValue({ sent: true, duplicate: false });
    mockSendInspection.mockResolvedValue({ sent: true, duplicate: false });
    mockSendClaim.mockResolvedValue({ sent: true, duplicate: false });
    mockRecordFailedEvent.mockResolvedValue(undefined);
  });

  it('dispatches issued notification with pending inspection metadata', async () => {
    await dispatchWebhookPolicyIssuedAlert(supabase, fullPolicy);

    expect(mockSendIssued).toHaveBeenCalledWith(
      expect.objectContaining({
        policyNumber: 'MCA-1',
        inspectionPending: true,
        inspectionUrl: 'https://inspect.mycover.ai/1',
      })
    );
  });

  it('skips rows lacking merchant_id without touching supabase or notifications', async () => {
    await dispatchWebhookPolicyIssuedAlert(supabase, { id: 'minimal-row' });
    expect(mockResolveContext).not.toHaveBeenCalled();
    expect(mockSendIssued).not.toHaveBeenCalled();
  });

  it('dispatches inspection retake alert and filters claim tokens', async () => {
    await dispatchWebhookInspectionAlert(
      supabase,
      fullPolicy,
      'retake',
      'evt-77'
    );
    expect(mockSendInspection).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'retake',
        cadenceKey: 'webhook',
        eventId: 'evt-77',
      })
    );

    await dispatchWebhookClaimAlert(supabase, {
      policy: fullPolicy,
      token: 'repair_estimate',
      stageLabel: 'Repair Estimate Submitted',
    });
    expect(mockSendClaim).not.toHaveBeenCalled();

    await dispatchWebhookClaimAlert(supabase, {
      policy: fullPolicy,
      token: 'pending',
      event: 'claim.submitted',
      stageLabel: 'Pending',
      claimId: 'claim-0',
    });
    expect(mockSendClaim).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 'submitted', claimId: 'claim-0' })
    );

    await dispatchWebhookClaimAlert(supabase, {
      policy: fullPolicy,
      token: 'declined',
      event: 'claim.disapproved',
      stageLabel: 'Declined',
      claimId: 'claim-2',
    });
    expect(mockSendClaim).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 'disapproved', claimId: 'claim-2' })
    );

    await dispatchWebhookClaimAlert(supabase, {
      policy: fullPolicy,
      token: 'declined',
      event: 'claim.rejected',
      stageLabel: 'Rejected',
      claimId: 'claim-3',
    });
    expect(mockSendClaim).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 'rejected', claimId: 'claim-3' })
    );

    await dispatchWebhookClaimAlert(supabase, {
      policy: fullPolicy,
      token: 'offer_sent',
      stageLabel: 'Offer Sent',
      claimId: 'claim-1',
    });
    expect(mockSendClaim).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 'offer_sent', claimId: 'claim-1' })
    );
  });

  it('queues retryable failed event when context is null or claim dispatch throws', async () => {
    mockResolveContext.mockResolvedValueOnce(null);
    await dispatchWebhookPolicyIssuedAlert(supabase, fullPolicy);
    expect(mockRecordFailedEvent).toHaveBeenCalledWith(
      supabase,
      expect.objectContaining({
        eventType: 'policy_issued_notified',
        dedupeKey: 'issued:pol-1',
        metadata: { inspectionPending: true },
      })
    );

    mockSendClaim.mockRejectedValueOnce(new Error('smtp down'));
    await dispatchWebhookClaimAlert(supabase, {
      policy: fullPolicy,
      token: 'approved',
      stageLabel: 'Approved',
      comment: 'Confirmed',
      claimId: 'claim-9',
    });
    expect(mockRecordFailedEvent).toHaveBeenLastCalledWith(
      supabase,
      expect.objectContaining({
        eventType: 'claim_status_notified',
        dedupeKey: 'claim:pol-1:approved:claim-9',
        metadata: {
          status: 'approved',
          stageLabel: 'Approved',
          comment: 'Confirmed',
          claimId: 'claim-9',
        },
      })
    );
  });
});
