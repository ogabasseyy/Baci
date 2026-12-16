import type { SupabaseClient } from '@supabase/supabase-js';
import type { ClaimMilestoneStatus } from '@/lib/email-templates/assurance-claim-update';
import { logger } from '@/lib/logger';
import { formatAssuranceDeviceLabel } from '@/services/assurance-lifecycle-types';
import type { MyCoverUpdatedPolicy } from './webhook-types';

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

async function loadLifecycleHelpers() {
  return await import('@/services/assurance-lifecycle-notifications');
}

/** Sends non-fatal Policy Issued email & push after a MyCover purchase webhook activates a policy. */
export async function dispatchWebhookPolicyIssuedAlert(
  supabase: SupabaseClient,
  policy: MyCoverUpdatedPolicy
): Promise<void> {
  if (!policy.merchant_id) return;
  try {
    const { resolveMerchantAssuranceContext, sendPolicyIssuedNotification } =
      await loadLifecycleHelpers();
    const context = await resolveMerchantAssuranceContext(
      supabase,
      policy.merchant_id
    );
    if (!context) return;

    await sendPolicyIssuedNotification({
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
    });
  } catch (err) {
    logger.warn({
      message: 'Non-fatal webhook policy issued alert skipped',
      error: err,
      policyId: policy.id,
    });
  }
}

/** Sends non-fatal Video Verification completed or retake alert after an inspection webhook. */
export async function dispatchWebhookInspectionAlert(
  supabase: SupabaseClient,
  policy: MyCoverUpdatedPolicy,
  mode: 'completed' | 'retake',
  eventId?: string
): Promise<void> {
  if (!policy.merchant_id) return;
  try {
    const {
      resolveMerchantAssuranceContext,
      sendInspectionStatusNotification,
    } = await loadLifecycleHelpers();
    const context = await resolveMerchantAssuranceContext(
      supabase,
      policy.merchant_id
    );
    if (!context) return;

    await sendInspectionStatusNotification({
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
    });
  } catch (err) {
    logger.warn({
      message: 'Non-fatal webhook inspection alert skipped',
      error: err,
      policyId: policy.id,
      mode,
    });
  }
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
  if (!params.policy.merchant_id || !status) {
    return;
  }
  try {
    const { resolveMerchantAssuranceContext, sendClaimMilestoneNotification } =
      await loadLifecycleHelpers();
    const context = await resolveMerchantAssuranceContext(
      supabase,
      params.policy.merchant_id
    );
    if (!context) return;

    await sendClaimMilestoneNotification({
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
    });
  } catch (err) {
    logger.warn({
      message: 'Non-fatal webhook claim milestone alert skipped',
      error: err,
      policyId: params.policy.id,
    });
  }
}
