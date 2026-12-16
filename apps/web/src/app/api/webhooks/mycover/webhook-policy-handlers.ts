import type { SupabaseClient } from '@supabase/supabase-js';
import type { MyCoverWebhookPayload } from '@/schemas/mycover-webhook';
import {
  buildPolicyPurchaseUpdatePayload,
  buildPolicyRenewalUpdatePayload,
  buildPolicyUpdatedPayload,
  getCurrentPolicyInspectionState,
  getHostedFlowLinks,
  isAdvancingRenewalExpiry,
  isPastPolicyExpiryDate,
  isTerminalPolicyStatus,
  notifyActivateProtectionIfDelivered,
} from './webhook-hosted-flows';
import {
  getOptionBFallbackLookups,
  getPolicyExpiryDate,
  getPolicyId,
  getPolicyLookup,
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
    if (!currentState) continue;

    if (isTerminalPolicyStatus(currentState.status)) {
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
      nextStatus,
      event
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
  const currentState = await getCurrentPolicyInspectionState(supabase, lookup);
  if (!currentState) {
    throw new Error('MyCover renewal webhook did not match a stored policy');
  }

  const normalizedStatus = currentState.status?.trim().toLowerCase();
  const renewalExpiry = getPolicyExpiryDate(data);
  if (
    normalizedStatus === 'cancelled' ||
    (normalizedStatus === 'expired' &&
      !isAdvancingRenewalExpiry(currentState.policy_expiry_date, renewalExpiry))
  ) {
    console.warn(
      '[MyCover Webhook] Ignoring out-of-order renewal webhook for terminal policy:',
      lookup.value.replace(/[\r\n]/g, '')
    );
    return;
  }

  const nextStatus = isPastPolicyExpiryDate(renewalExpiry)
    ? 'expired'
    : 'active';
  const { data: updatedPolicy, error } = await supabase
    .from('order_insurance_policies')
    .update(
      buildPolicyRenewalUpdatePayload(
        hostedFlowLinks,
        currentState,
        renewalExpiry,
        nextStatus
      )
    )
    .eq(lookup.column, lookup.value)
    .neq('status', 'cancelled')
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
  const expiryDate = getPolicyExpiryDate(data);
  const currentInspectionState =
    hostedFlowLinks.inspection_link || expiryDate
      ? await getCurrentPolicyInspectionState(supabase, lookup)
      : null;
  const { data: updatedPolicy, error } = await supabase
    .from('order_insurance_policies')
    .update(
      buildPolicyUpdatedPayload(data, hostedFlowLinks, currentInspectionState)
    )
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

  // Zero rows matched — the same MyCover account also emits events for test/other-channel policies.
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
      .eq('status', 'processing')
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

/**
 * Reconciles pending dashboard renewals when MyCover reports `renewal.failed`
 * without altering policy activation `status` or expiry.
 */
export async function handlePolicyRenewalFailed(
  supabase: SupabaseClient,
  data: MyCoverWebhookPayload['data']
) {
  const primary = getPolicyLookup(data, { dataIdColumn: 'mycover_policy_id' });
  const requestId =
    data.request_id?.trim() || data.essential?.request_id?.trim();
  const referenceId =
    data.reference_id?.trim() || data.essential?.reference_id?.trim();

  const candidates: Array<{ column: string; value: string }> = [];
  const seen = new Set<string>();
  const addCandidate = (column: string, value: string | null | undefined) => {
    const normalized = value?.trim();
    if (!normalized) return;
    const key = `${column}:${normalized}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({ column, value: normalized });
  };

  if (primary) {
    addCandidate(primary.column, primary.value);
  }
  addCandidate('last_renewal_request_id', requestId);
  addCandidate('last_renewal_request_id', referenceId);

  if (candidates.length === 0) {
    console.warn(
      '[MyCover Webhook] Failed renewal without policy or request reference'
    );
    return;
  }

  for (const candidate of candidates) {
    const { data: row, error } = await supabase
      .from('order_insurance_policies')
      .update({
        last_renewal_status: 'failed',
        updated_at: new Date().toISOString(),
      })
      .eq(candidate.column, candidate.value)
      .eq('last_renewal_status', 'pending')
      .select('id')
      .maybeSingle<MyCoverUpdatedPolicy>();

    if (error) {
      console.error(
        '[MyCover Webhook] Failed to record failed policy renewal:',
        error
      );
      throw error;
    }

    if (row) {
      return;
    }
  }
}
