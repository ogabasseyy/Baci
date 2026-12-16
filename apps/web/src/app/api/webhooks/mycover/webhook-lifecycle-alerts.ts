import type { SupabaseClient } from '@supabase/supabase-js';
import type { ClaimMilestoneStatus } from '@/lib/email-templates/assurance-claim-update';
import { logger } from '@/lib/logger';
import {
  type AssuranceLifecycleEventType,
  recordFailedAssuranceLifecycleEvent,
} from '@/services/assurance-lifecycle-events';
import { formatAssuranceDeviceLabel } from '@/services/assurance-lifecycle-types';
import type { MyCoverUpdatedPolicy } from './webhook-types';

type LifecycleHelpersModule =
  typeof import('@/services/assurance-lifecycle-notifications');

export function toClaimMilestoneStatus(
  token: string,
  event?: string,
  stageLabel?: string
): ClaimMilestoneStatus | null {
  switch (token) {
    case 'pending':
    case 'submitted':
      return 'submitted';
    case 'offer_sent':
      return 'offer_sent';
    case 'approved':
      return 'approved';
    case 'paid':
      return 'paid';
    case 'disapproved':
      return 'disapproved';
    case 'rejected':
      return 'rejected';
    case 'declined':
      return event?.toLowerCase() === 'claim.disapproved' ||
        stageLabel?.toLowerCase().includes('disapprov')
        ? 'disapproved'
        : 'rejected';
    default:
      return null;
  }
}

async function dispatchAlertWithRetry(
  supabase: SupabaseClient,
  policy: MyCoverUpdatedPolicy,
  spec: {
    eventType: AssuranceLifecycleEventType;
    dedupeKey: string;
    metadata: Record<string, unknown>;
    label: string;
  },
  send: (
    helpers: LifecycleHelpersModule,
    context: NonNullable<
      Awaited<
        ReturnType<LifecycleHelpersModule['resolveMerchantAssuranceContext']>
      >
    >
  ) => Promise<{ sent: boolean; duplicate: boolean }>
): Promise<void> {
  if (!policy.merchant_id) return;
  const recordFailure = () =>
    recordFailedAssuranceLifecycleEvent(supabase, {
      merchantId: policy.merchant_id as string,
      policyId: policy.id,
      orderId: policy.order_id,
      eventType: spec.eventType,
      dedupeKey: spec.dedupeKey,
      channel: policy.customer_email
        ? 'email'
        : policy.customer_id
          ? 'push'
          : 'system',
      recipientEmail: policy.customer_email,
      metadata: spec.metadata,
    });

  try {
    const helpers = await import(
      '@/services/assurance-lifecycle-notifications'
    );
    const context = await helpers.resolveMerchantAssuranceContext(
      supabase,
      policy.merchant_id
    );
    if (!context) {
      await recordFailure();
      return;
    }

    const res = await send(helpers, context);
    if (!res.sent && !res.duplicate) {
      logger.warn({
        message: `Webhook ${spec.label} queued for cron retry`,
        policyId: policy.id,
      });
    }
  } catch (err) {
    logger.warn({
      message: `Non-fatal webhook ${spec.label} failed; queuing retry`,
      error: err,
      policyId: policy.id,
    });
    await recordFailure();
  }
}

/** Sends non-fatal Policy Issued email & push after a MyCover purchase webhook activates a policy. */
export async function dispatchWebhookPolicyIssuedAlert(
  supabase: SupabaseClient,
  policy: MyCoverUpdatedPolicy
): Promise<void> {
  await dispatchAlertWithRetry(
    supabase,
    policy,
    {
      eventType: 'policy_issued_notified',
      dedupeKey: `issued:${policy.id}`,
      metadata: { inspectionPending: policy.inspection_status === 'pending' },
      label: 'policy issued alert',
    },
    (helpers, context) =>
      helpers.sendPolicyIssuedNotification({
        supabase,
        context,
        policyId: policy.id,
        orderId: policy.order_id,
        customerId: policy.customer_id,
        customerEmail: policy.customer_email,
        customerName: policy.customer_name,
        policyNumber: policy.mycover_policy_number || 'Active Policy',
        deviceLabel: formatAssuranceDeviceLabel(policy.items_insured),
        expiryDate: policy.policy_expiry_date,
        certificateUrl: policy.certificate_url,
        inspectionPending: policy.inspection_status === 'pending',
        inspectionUrl: policy.inspection_link,
      })
  );
}

/** Sends non-fatal Video Verification completed or retake alert after an inspection webhook. */
export async function dispatchWebhookInspectionAlert(
  supabase: SupabaseClient,
  policy: MyCoverUpdatedPolicy,
  mode: 'completed' | 'retake',
  eventId?: string
): Promise<void> {
  await dispatchAlertWithRetry(
    supabase,
    policy,
    {
      eventType:
        mode === 'completed'
          ? 'inspection_completed_notified'
          : 'inspection_failed_notified',
      dedupeKey:
        mode === 'retake' && eventId
          ? `insp:retake:webhook:${policy.id}:${eventId}`
          : `insp:${mode}:webhook:${policy.id}`,
      metadata: {
        mode,
        cadenceKey: 'webhook',
        ...(eventId ? { eventId } : {}),
      },
      label: 'inspection alert',
    },
    (helpers, context) =>
      helpers.sendInspectionStatusNotification({
        supabase,
        context,
        policyId: policy.id,
        orderId: policy.order_id,
        mode,
        cadenceKey: 'webhook',
        eventId,
        customerId: policy.customer_id,
        customerEmail: policy.customer_email,
        customerName: policy.customer_name,
        policyNumber: policy.mycover_policy_number || 'Active Policy',
        deviceLabel: formatAssuranceDeviceLabel(policy.items_insured),
        inspectionUrl: policy.inspection_link,
      })
  );
}

/** Sends non-fatal customer milestone alerts on claim state updates. */
export async function dispatchWebhookClaimAlert(
  supabase: SupabaseClient,
  params: {
    policy: MyCoverUpdatedPolicy;
    token: string;
    event?: string;
    stageLabel: string;
    comment?: string;
    claimId?: string;
  }
): Promise<void> {
  const status = toClaimMilestoneStatus(
    params.token,
    params.event,
    params.stageLabel
  );
  if (!status) return;

  await dispatchAlertWithRetry(
    supabase,
    params.policy,
    {
      eventType: 'claim_status_notified',
      dedupeKey: `claim:${params.policy.id}:${status}:${params.claimId || 'na'}`,
      metadata: {
        status,
        stageLabel: params.stageLabel,
        ...(params.comment ? { comment: params.comment } : {}),
        ...(params.claimId ? { claimId: params.claimId } : {}),
      },
      label: 'claim milestone alert',
    },
    (helpers, context) =>
      helpers.sendClaimMilestoneNotification({
        supabase,
        context,
        policyId: params.policy.id,
        orderId: params.policy.order_id,
        status,
        stageLabel: params.stageLabel,
        comment: params.comment,
        claimId: params.claimId,
        customerId: params.policy.customer_id,
        customerEmail: params.policy.customer_email,
        customerName: params.policy.customer_name,
        policyNumber: params.policy.mycover_policy_number || 'Active Policy',
        deviceLabel: formatAssuranceDeviceLabel(params.policy.items_insured),
        claimUrl: params.policy.claim_link,
      })
  );
}
