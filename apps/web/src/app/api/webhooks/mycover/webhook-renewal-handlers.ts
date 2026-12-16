import type { SupabaseClient } from '@supabase/supabase-js';
import {
  buildPolicyRenewalUpdatePayload,
  isAdvancingRenewalExpiry,
} from './webhook-hosted-flows';
import { getPolicyLookup } from './webhook-policy-lookups';
import type {
  MyCoverPolicyInspectionState,
  MyCoverPolicyLookup,
  MyCoverUpdatedPolicy,
  MyCoverWebhookData,
} from './webhook-types';

export function collectRenewalOperationRefs(
  data: MyCoverWebhookData
): string[] {
  const candidates = [
    data.request_id,
    data.essential?.request_id,
    data.reference_id,
    data.essential?.reference_id,
  ];
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const raw of candidates) {
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    unique.push(trimmed);
  }
  return unique;
}

export function shouldCompletePendingRenewal(
  currentState: MyCoverPolicyInspectionState | null,
  renewalExpiry: string | null | undefined,
  nextStatus: 'active' | 'expired',
  operationRefs: readonly string[]
): boolean {
  if (
    nextStatus !== 'active' ||
    currentState?.last_renewal_status !== 'pending'
  ) {
    return false;
  }
  const pendingRequestId = currentState.last_renewal_request_id?.trim() || null;
  if (pendingRequestId) {
    if (operationRefs.length > 0) {
      return operationRefs.includes(pendingRequestId);
    }
    return isAdvancingRenewalExpiry(
      currentState.policy_expiry_date,
      renewalExpiry
    );
  }
  return isAdvancingRenewalExpiry(
    currentState.policy_expiry_date,
    renewalExpiry
  );
}

export async function applyPolicyRenewalUpdate(
  supabase: SupabaseClient,
  lookup: MyCoverPolicyLookup,
  hostedFlowLinks: { claim_link?: string; inspection_link?: string },
  currentState: MyCoverPolicyInspectionState | null,
  renewalExpiry: string | null | undefined,
  nextStatus: 'active' | 'expired',
  data: MyCoverWebhookData
): Promise<MyCoverUpdatedPolicy | null> {
  const operationRefs = collectRenewalOperationRefs(data);
  const completePendingRenewal = shouldCompletePendingRenewal(
    currentState,
    renewalExpiry,
    nextStatus,
    operationRefs
  );

  if (completePendingRenewal) {
    const pendingRequestId =
      currentState?.last_renewal_request_id?.trim() || null;
    const completingPayload = buildPolicyRenewalUpdatePayload(
      hostedFlowLinks,
      currentState,
      renewalExpiry,
      nextStatus,
      { completePendingRenewal: true }
    );
    let query = supabase
      .from('order_insurance_policies')
      .update(completingPayload)
      .eq(lookup.column, lookup.value)
      .neq('status', 'cancelled')
      .eq('last_renewal_status', 'pending');
    if (pendingRequestId) {
      query = query.eq('last_renewal_request_id', pendingRequestId);
    }
    const { data: completedRow, error: completeErr } = await query
      .select('id, order_id')
      .maybeSingle<MyCoverUpdatedPolicy>();
    if (completeErr) {
      console.error('[MyCover Webhook] Failed to renew policy:', completeErr);
      throw completeErr;
    }
    if (completedRow) {
      return completedRow;
    }
  }

  const fallbackPayload = buildPolicyRenewalUpdatePayload(
    hostedFlowLinks,
    currentState,
    renewalExpiry,
    nextStatus,
    { completePendingRenewal: false }
  );
  const { data: updatedPolicy, error } = await supabase
    .from('order_insurance_policies')
    .update(fallbackPayload)
    .eq(lookup.column, lookup.value)
    .neq('status', 'cancelled')
    .select('id, order_id')
    .maybeSingle<MyCoverUpdatedPolicy>();
  if (error) {
    console.error('[MyCover Webhook] Failed to renew policy:', error);
    throw error;
  }
  return updatedPolicy ?? null;
}

/**
 * Reconciles pending dashboard renewals when MyCover reports `renewal.failed`
 * without altering policy activation `status` or expiry. When operation
 * references (`request_id`/`reference_id`) are supplied, only a pending
 * attempt with that matching `last_renewal_request_id` (or an in-flight
 * reservation whose `last_renewal_request_id` is still null) is failed.
 */
export async function handlePolicyRenewalFailed(
  supabase: SupabaseClient,
  data: MyCoverWebhookData
) {
  const primary = getPolicyLookup(data, { dataIdColumn: 'mycover_policy_id' });
  const refs = collectRenewalOperationRefs(data);

  if (!primary && refs.length === 0) {
    console.warn(
      '[MyCover Webhook] Failed renewal without policy or request reference'
    );
    return;
  }

  const nowIso = new Date().toISOString();

  if (refs.length > 0) {
    for (const ref of refs) {
      let query = supabase
        .from('order_insurance_policies')
        .update({ last_renewal_status: 'failed', updated_at: nowIso })
        .eq('last_renewal_request_id', ref)
        .eq('last_renewal_status', 'pending');
      if (primary) {
        query = query.eq(primary.column, primary.value);
      }
      const { data: row, error } = await query
        .select('id')
        .maybeSingle<MyCoverUpdatedPolicy>();
      if (error) {
        console.error(
          '[MyCover Webhook] Failed to record failed policy renewal:',
          error
        );
        throw error;
      }
      if (row) return;
    }

    if (primary) {
      const { data: row, error } = await supabase
        .from('order_insurance_policies')
        .update({ last_renewal_status: 'failed', updated_at: nowIso })
        .eq(primary.column, primary.value)
        .eq('last_renewal_status', 'pending')
        .is('last_renewal_request_id', null)
        .select('id')
        .maybeSingle<MyCoverUpdatedPolicy>();
      if (error) {
        console.error(
          '[MyCover Webhook] Failed to record in-flight failed policy renewal:',
          error
        );
        throw error;
      }
      if (row) return;
    }
    return;
  }

  if (primary) {
    const { error } = await supabase
      .from('order_insurance_policies')
      .update({ last_renewal_status: 'failed', updated_at: nowIso })
      .eq(primary.column, primary.value)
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
  }
}
