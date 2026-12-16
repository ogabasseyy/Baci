import type { SupabaseClient } from '@supabase/supabase-js';
import {
  claimStatusLabel,
  normalizeClaimStatus,
} from '@/lib/insurance/claim-status';
import type { MyCoverWebhookPayload } from '@/schemas/mycover-webhook';
import { getHostedFlowLinks } from './webhook-hosted-flows';
import {
  dispatchWebhookClaimAlert,
  dispatchWebhookInspectionAlert,
} from './webhook-lifecycle-alerts';
import {
  getExplicitPolicyId,
  isPreLossInspectionApproved,
} from './webhook-policy-lookups';
import {
  type MyCoverUpdatedPolicy,
  POLICY_WEBHOOK_RETURN_COLUMNS,
} from './webhook-types';

export async function handleInspectionCompleted(
  supabase: SupabaseClient,
  data: MyCoverWebhookPayload['data']
) {
  const inspectionCategory = data.meta?.category ?? data.essential?.category;
  if (inspectionCategory !== 'preloss') {
    return;
  }

  const policyId =
    data.meta?.policy_id || data.essential?.policy_id || data.policy_id;
  if (!policyId) {
    console.warn('[MyCover Webhook] inspection.completed without policy_id');
    return;
  }

  // A pre-loss inspection that completes UNAPPROVED means the device failed
  // inspection, so coverage must NOT activate — do not persist completion or the
  // claim link (see route.test.ts "does not activate coverage for unapproved").
  if (!isPreLossInspectionApproved(data)) {
    console.warn(
      '[MyCover Webhook] Ignored unapproved pre-loss inspection:',
      policyId.replace(/[\r\n]/g, '')
    );
    return;
  }

  const { claim_link: claimLink } = getHostedFlowLinks(data);

  const { data: updatedPolicy, error } = await supabase
    .from('order_insurance_policies')
    .update({
      ...(claimLink ? { claim_link: claimLink } : {}),
      inspection_status: 'completed',
      updated_at: new Date().toISOString(),
    })
    .eq('mycover_policy_id', policyId)
    .select(POLICY_WEBHOOK_RETURN_COLUMNS)
    .maybeSingle<MyCoverUpdatedPolicy>();

  if (error) {
    console.error(
      '[MyCover Webhook] Failed to mark inspection complete:',
      error
    );
    throw error;
  }

  const safeIdentifier = policyId.replace(/[\r\n]/g, '');

  // No-op (not an error): the same MyCover account also emits inspection
  // webhooks for policies we don't store (test account, other channels).
  if (!updatedPolicy) {
    console.warn(
      '[MyCover Webhook] inspection.completed matched no stored policy:',
      safeIdentifier
    );
    return;
  }

  console.log(
    '[MyCover Webhook] Pre-loss inspection completed:',
    safeIdentifier
  );

  await dispatchWebhookInspectionAlert(supabase, updatedPolicy, 'completed');
}

/** Handles explicit failed/rejected pre-loss video verification events. */
export async function handleInspectionFailed(
  supabase: SupabaseClient,
  data: MyCoverWebhookPayload['data'],
  eventId?: string
) {
  const inspectionCategory = data.meta?.category ?? data.essential?.category;
  if (inspectionCategory && inspectionCategory !== 'preloss') {
    return;
  }

  const policyId =
    data.meta?.policy_id || data.essential?.policy_id || data.policy_id;
  if (!policyId) {
    console.warn('[MyCover Webhook] inspection.failed without policy_id');
    return;
  }

  const { inspection_link: inspectionLink } = getHostedFlowLinks(data);
  const { data: updatedPolicy, error } = await supabase
    .from('order_insurance_policies')
    .update({
      ...(inspectionLink ? { inspection_link: inspectionLink } : {}),
      inspection_status: 'failed',
      updated_at: new Date().toISOString(),
    })
    .eq('mycover_policy_id', policyId)
    .or('inspection_status.is.null,inspection_status.neq.completed')
    .select(POLICY_WEBHOOK_RETURN_COLUMNS)
    .maybeSingle<MyCoverUpdatedPolicy>();

  if (error) {
    console.error(
      '[MyCover Webhook] Failed to record inspection failure:',
      error
    );
    throw error;
  }

  if (updatedPolicy) {
    await dispatchWebhookInspectionAlert(
      supabase,
      updatedPolicy,
      'retake',
      eventId
    );
  }
}

export async function handleClaimUpdate(
  supabase: SupabaseClient,
  payload: MyCoverWebhookPayload
) {
  const { event, data } = payload;
  const policyId = getExplicitPolicyId(data);
  if (!policyId) return;

  // The authoritative claim state is `data.essential.status`; legacy claim
  // webhooks can also place it on `data.status` or `data.claim_status`. Fall
  // back to the event name only when the payload has no explicit claim state.
  const rawStatus = data.essential?.status ?? data.claim_status ?? data.status;
  const token = normalizeClaimStatus(rawStatus, event);
  const stage = rawStatus?.trim() || claimStatusLabel(token);
  const claimProgress = data.meta?.progress;
  const claimComment = data.essential?.comment ?? data.meta?.comment;

  const updateData: Record<string, unknown> = {
    claim_status: token,
    claim_stage: stage,
    updated_at: new Date().toISOString(),
  };
  // Only write progress/comment when the payload carries them — a claim.updated
  // that omits these must NOT wipe previously-stored details (matches
  // syncClaimsStatus and the documented webhook contract).
  if (claimProgress !== undefined) updateData.claim_progress = claimProgress;
  if (claimComment !== undefined) updateData.claim_comment = claimComment;
  const { claim_link: claimLink } = getHostedFlowLinks(data);
  if (claimLink) updateData.claim_link = claimLink;
  // Claim webhooks may carry the claim's primary id as `data.id` when
  // `data.claim_id` is absent — persist either so claim_id isn't left null.
  const claimId = data.claim_id ?? data.id;
  if (claimId) updateData.claim_id = claimId;
  if (token === 'approved' || token === 'paid') {
    updateData.status = 'claimed';
  }

  const { data: updatedPolicy, error } = await supabase
    .from('order_insurance_policies')
    .update(updateData)
    .eq('mycover_policy_id', policyId)
    .select(POLICY_WEBHOOK_RETURN_COLUMNS)
    .maybeSingle<MyCoverUpdatedPolicy>();

  if (error) {
    console.error('[MyCover Webhook] Failed to update claim:', {
      error,
      policyId,
    });
    throw error;
  }

  if (!updatedPolicy) {
    const safePolicyId = policyId.replace(/[\r\n]/g, '');
    console.warn('[MyCover Webhook] claim update matched no stored policy:', {
      policyId: safePolicyId,
    });
    return;
  }

  await dispatchWebhookClaimAlert(supabase, {
    policy: updatedPolicy,
    token,
    event,
    stageLabel: stage,
    comment: claimComment ?? undefined,
    claimId: claimId ?? updatedPolicy.claim_id ?? undefined,
  });
}
