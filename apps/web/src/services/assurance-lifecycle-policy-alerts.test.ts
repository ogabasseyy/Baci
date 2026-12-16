// @vitest-environment node

import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  sendClaimMilestoneNotification,
  sendInspectionStatusNotification,
} from './assurance-lifecycle-policy-alerts';

const mockDeliver = vi.fn();

vi.mock('./assurance-lifecycle-delivery', () => ({
  deliverLifecycleNotification: (...args: unknown[]) => mockDeliver(...args),
}));

describe('assurance-lifecycle-policy-alerts', () => {
  const supabase = {} as SupabaseClient;
  const context = {
    merchantId: 'merch-1',
    merchantName: 'Ogabassey',
    assuranceUrl: 'https://ogabassey.com/account/assurance',
    supportEmail: 'support@ogabassey.com',
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockDeliver.mockResolvedValue({
      sent: true,
      duplicate: false,
      channel: 'email',
      eventType: 'inspection_reminder_d2',
    });
  });

  it('dispatches pending, completed, and retake inspection alerts with stable dedupe keys', async () => {
    await sendInspectionStatusNotification({
      supabase,
      context,
      policyId: 'pol-1',
      orderId: 'ord-1',
      mode: 'pending',
      cadenceKey: 'd2',
      customerId: 'cust-1',
      customerEmail: 'buyer@example.com',
      policyNumber: 'MCA-1',
      deviceLabel: 'iPhone 16',
      inspectionUrl: 'https://inspect.mycover.ai/1',
    });
    expect(mockDeliver).toHaveBeenLastCalledWith(
      expect.objectContaining({
        eventType: 'inspection_reminder_d2',
        dedupeKey: 'insp:pending:d2:pol-1',
        subject: 'Complete Video Verification (MCA-1)',
      })
    );

    await sendInspectionStatusNotification({
      supabase,
      context,
      policyId: 'pol-1',
      mode: 'completed',
      cadenceKey: 'webhook',
      customerEmail: 'buyer@example.com',
      policyNumber: 'MCA-1',
      deviceLabel: 'iPhone 16',
    });
    expect(mockDeliver).toHaveBeenLastCalledWith(
      expect.objectContaining({
        eventType: 'inspection_completed_notified',
        dedupeKey: 'insp:completed:webhook:pol-1',
        subject: 'Video Verification Approved (MCA-1)',
      })
    );

    await sendInspectionStatusNotification({
      supabase,
      context,
      policyId: 'pol-1',
      mode: 'retake',
      cadenceKey: 'd5',
      customerEmail: 'buyer@example.com',
      policyNumber: 'MCA-1',
      deviceLabel: 'iPhone 16',
      inspectionUrl: 'https://inspect.mycover.ai/retry',
    });
    expect(mockDeliver).toHaveBeenLastCalledWith(
      expect.objectContaining({
        eventType: 'inspection_failed_notified',
        dedupeKey: 'insp:retake:d5:pol-1',
        subject: 'Retake Needed: Video Verification (MCA-1)',
      })
    );

    await sendInspectionStatusNotification({
      supabase,
      context,
      policyId: 'pol-1',
      mode: 'retake',
      cadenceKey: 'webhook',
      eventId: 'evt-42',
      customerEmail: 'buyer@example.com',
      policyNumber: 'MCA-1',
      deviceLabel: 'iPhone 16',
    });
    expect(mockDeliver).toHaveBeenLastCalledWith(
      expect.objectContaining({
        eventType: 'inspection_failed_notified',
        dedupeKey: 'insp:retake:webhook:pol-1:evt-42',
      })
    );
  });

  it('dispatches claim milestone notifications with status-specific subjects and dedupe keys', async () => {
    await sendClaimMilestoneNotification({
      supabase,
      context,
      policyId: 'pol-1',
      status: 'offer_sent',
      stageLabel: 'Offer Sent',
      claimId: 'clm-10',
      customerEmail: 'buyer@example.com',
      policyNumber: 'MCA-1',
      deviceLabel: 'iPhone 16',
      claimUrl: 'https://claim.mycover.ai/offer',
    });
    expect(mockDeliver).toHaveBeenLastCalledWith(
      expect.objectContaining({
        eventType: 'claim_status_notified',
        dedupeKey: 'claim:pol-1:offer_sent:clm-10',
        subject: 'Claim Settlement Offer Ready (MCA-1)',
      })
    );

    await sendClaimMilestoneNotification({
      supabase,
      context,
      policyId: 'pol-1',
      status: 'paid',
      stageLabel: 'Paid',
      customerEmail: 'buyer@example.com',
      policyNumber: 'MCA-1',
      deviceLabel: 'iPhone 16',
    });
    expect(mockDeliver).toHaveBeenLastCalledWith(
      expect.objectContaining({
        dedupeKey: 'claim:pol-1:paid:na',
        subject: 'Assurance Claim Update: Paid (MCA-1)',
      })
    );
  });
});
