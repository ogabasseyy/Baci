import type { SupabaseClient } from '@supabase/supabase-js';
import type { MyCoverWebhookPayload } from '@/schemas/mycover-webhook';
import {
  buildPolicyPurchaseUpdatePayload,
  getCurrentPolicyInspectionState,
  getHostedFlowLinks,
  hostedFlowUpdateColumns,
  isPastPolicyExpiryDate,
  notifyActivateProtectionIfDelivered,
} from './webhook-hosted-flows';
import {
  getCertificateUrl,
  getOptionBFallbackLookups,
  getPolicyExpiryDate,
  getPolicyId,
  getPolicyLookup,
  getPolicyNumber,
  resolveRenewalPolicyLookup,
} from './webhook-policy-lookups';
import type { MyCoverUpdatedPolicy } from './webhook-types';

export async function handlePolicyPurchased(
  supabase: SupabaseClient,
  data: MyCoverWebhookPayload['data'],
  event: MyCoverWebhookPayload['event']
) {
  const lookup = getPolicyLookup(data, {
    dataIdColumn:
      event === 'purchase.successful'
        ? 'mycover_purchase_id'
        : 'mycover_policy_id',
  });
  const candidates = [
    ...(lookup ? [lookup] : []),
    ...getOptionBFallbackLookups(data),
  ];
  if (candidates.length === 0) {
    console.warn('[MyCover Webhook] Policy purchased without policy_id');
    return;
  }

  const hostedFlowLinks = getHostedFlowLinks(data);
  const expiryDate = getPolicyExpiryDate(data);
  const nextStatus = isPastPolicyExpiryDate(expiryDate) ? 'expired' : 'active';

  let matchedLookup = candidates[0];
  let updatedPolicy: MyCoverUpdatedPolicy | null = null;

  for (const candidate of candidates) {
    const currentState = await getCurrentPolicyInspectionState(
      supabase,
      candidate
    );
    if (!currentState) {
      continue;
    }

    const existingStatus = currentState.status?.trim().toLowerCase();
    if (existingStatus === 'expired' || existingStatus === 'cancelled') {
      console.warn(
        '[MyCover Webhook] Ignoring out-of-order purchase webhook for terminal policy:',
        candidate.value.replace(/[\r\n]/g, '')
      );
      return;
    }

    const updatePayload = buildPolicyPurchaseUpdatePayload(
      data,
      hostedFlowLinks,
      currentState,
      expiryDate,
      nextStatus
    );

    const { data: candidateRow, error } = await supabase
      .from('order_insurance_policies')
      .update(updatePayload)
      .eq(candidate.column, candidate.value)
      .neq('status', 'expired')
      .neq('status', 'cancelled')
      .select('id, order_id')
      .maybeSingle<MyCoverUpdatedPolicy>();

    if (error) {
      console.error('[MyCover Webhook] Failed to update policy:', error);
      throw error;
    }

    if (candidateRow) {
      matchedLookup = candidate;
      updatedPolicy = candidateRow;
      break;
    }
  }

  if (!updatedPolicy) {
    throw new Error('MyCover purchase webhook did not match a stored policy');
  }

  const safeIdentifier = matchedLookup.value.replace(/[\r\n]/g, '');
  console.log('[MyCover Webhook] Policy confirmed:', safeIdentifier);

  if (hostedFlowLinks.inspection_link && updatedPolicy.order_id) {
    await notifyActivateProtectionIfDelivered(updatedPolicy.order_id);
  }
}

export async function handlePolicyRenewed(
  supabase: SupabaseClient,
  data: MyCoverWebhookPayload['data'],
  event: MyCoverWebhookPayload['event'],
  configuredSecret: string
) {
  const resolvesDataIdAsPurchase =
    event === 'purchase.renewed' || event === 'renewal.successful';
  let lookup = getPolicyLookup(data, {
    dataIdColumn: resolvesDataIdAsPurchase ? null : 'mycover_policy_id',
  });
  if (!lookup && resolvesDataIdAsPurchase && data.id) {
    lookup = await resolveRenewalPolicyLookup(data.id, configuredSecret);
  }

  if (!lookup) {
    throw new Error(
      'MyCover renewal webhook missing stored policy or purchase identifier'
    );
  }

  const hostedFlowLinks = getHostedFlowLinks(data);
  const currentInspectionState = hostedFlowLinks.inspection_link
    ? await getCurrentPolicyInspectionState(supabase, lookup)
    : null;
  const renewalExpiry = getPolicyExpiryDate(data);
  const nextStatus = isPastPolicyExpiryDate(renewalExpiry)
    ? 'expired'
    : 'active';
  const { data: updatedPolicy, error } = await supabase
    .from('order_insurance_policies')
    .update({
      policy_expiry_date: renewalExpiry,
      status: nextStatus,
      ...(nextStatus === 'active' ? { expiry_reminder_sent_at: null } : {}),
      updated_at: new Date().toISOString(),
      ...hostedFlowUpdateColumns(hostedFlowLinks, currentInspectionState),
    })
    .eq(lookup.column, lookup.value)
    .select('id, order_id')
    .maybeSingle<MyCoverUpdatedPolicy>();

  if (error) {
    console.error('[MyCover Webhook] Failed to renew policy:', error);
    throw error;
  }

  if (!updatedPolicy) {
    throw new Error('MyCover renewal webhook did not match a stored policy');
  }

  if (hostedFlowLinks.inspection_link && updatedPolicy.order_id) {
    await notifyActivateProtectionIfDelivered(updatedPolicy.order_id);
  }
}

/**
 * Handle `policy.updated` — chiefly certificate (re)generation, but also policy
 * detail edits. Best-effort: a policy we don't track simply matches no row.
 */
export async function handlePolicyUpdated(
  supabase: SupabaseClient,
  data: MyCoverWebhookPayload['data']
) {
  const lookup = getPolicyLookup(data, { dataIdColumn: 'mycover_policy_id' });
  if (!lookup) return;

  const hostedFlowLinks = getHostedFlowLinks(data);
  const currentInspectionState = hostedFlowLinks.inspection_link
    ? await getCurrentPolicyInspectionState(supabase, lookup)
    : null;
  const update: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
    ...hostedFlowUpdateColumns(hostedFlowLinks, currentInspectionState),
  };
  const certificateUrl = getCertificateUrl(data);
  const policyNumber = getPolicyNumber(data);
  const expiryDate = getPolicyExpiryDate(data);
  if (certificateUrl) update.certificate_url = certificateUrl;
  if (policyNumber) update.mycover_policy_number = policyNumber;
  if (expiryDate) {
    update.policy_expiry_date = expiryDate;
    update.expiry_reminder_sent_at = null;
  }

  const { data: updatedPolicy, error } = await supabase
    .from('order_insurance_policies')
    .update(update)
    .eq(lookup.column, lookup.value)
    .select('id, order_id')
    .maybeSingle<MyCoverUpdatedPolicy>();

  if (error) {
    console.error('[MyCover Webhook] Failed to apply policy.updated:', error);
    throw error;
  }

  if (hostedFlowLinks.inspection_link && updatedPolicy?.order_id) {
    await notifyActivateProtectionIfDelivered(updatedPolicy.order_id);
  }
}

export async function handlePolicyExpired(
  supabase: SupabaseClient,
  data: MyCoverWebhookPayload['data']
) {
  const policyId = getPolicyId(data);
  if (!policyId) return;

  const { data: expiredPolicy, error } = await supabase
    .from('order_insurance_policies')
    .update({
      status: 'expired',
      updated_at: new Date().toISOString(),
    })
    .eq('mycover_policy_id', policyId)
    .select('id')
    .maybeSingle<MyCoverUpdatedPolicy>();

  if (error) {
    console.error('[MyCover Webhook] Failed to expire policy:', {
      error,
      policyId,
    });
    throw error;
  }

  // Zero rows matched — the same MyCover account also emits events for policies
  // we don't store (test account, other channels). Surface it for observability
  // instead of silently 200-ing.
  if (!expiredPolicy) {
    console.warn(
      '[MyCover Webhook] policy.expired matched no stored policy:',
      policyId.replace(/[\r\n]/g, '')
    );
  }
}

export async function handlePolicyPurchaseFailed(
  supabase: SupabaseClient,
  data: MyCoverWebhookPayload['data']
) {
  const primary = getPolicyLookup(data, {
    dataIdColumn: 'mycover_purchase_id',
  });
  const candidates = [
    ...(primary ? [primary] : []),
    ...getOptionBFallbackLookups(data),
  ];
  if (candidates.length === 0) {
    console.warn('[MyCover Webhook] Failed purchase without policy/reference');
    return;
  }

  const failureReason =
    data.failure_reason ||
    data.essential?.failure_reason ||
    data.reason ||
    data.essential?.comment ||
    'MyCover policy activation failed';

  for (const candidate of candidates) {
    const { data: row, error } = await supabase
      .from('order_insurance_policies')
      .update({
        status: 'failed',
        activation_failure_reason: failureReason,
        updated_at: new Date().toISOString(),
      })
      .eq(candidate.column, candidate.value)
      .neq('status', 'active')
      .select('id')
      .maybeSingle<MyCoverUpdatedPolicy>();

    if (error) {
      console.error(
        '[MyCover Webhook] Failed to record failed purchase:',
        error
      );
      throw error;
    }

    if (row) {
      return;
    }
  }
}
