import type { SupabaseClient } from '@supabase/supabase-js';
import { getPolicyLookup } from './webhook-policy-lookups';
import type { MyCoverUpdatedPolicy, MyCoverWebhookData } from './webhook-types';

function collectRenewalFailureRefs(data: MyCoverWebhookData): string[] {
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
  const refs = collectRenewalFailureRefs(data);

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
