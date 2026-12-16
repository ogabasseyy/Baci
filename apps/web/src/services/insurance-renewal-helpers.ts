import type { SupabaseClient } from '@supabase/supabase-js';

export interface RenewalPolicyRow {
  id: string;
  merchant_id: string;
  mycover_policy_id: string | null;
  mycover_product_id: string | null;
  mycover_policy_number: string | null;
  mycover_request_id: string | null;
  status: string | null;
  policy_expiry_date: string | null;
  certificate_url: string | null;
  coverage_amount: number | null;
  premium_amount: number | null;
  last_renewal_idempotency_key: string | null;
  last_renewal_status: string | null;
  last_renewal_request_id: string | null;
}

export type RenewMerchantPolicyResult =
  | {
      success: true;
      previewOnly: true;
      policyId: string;
      estimatedPremium: number | null;
    }
  | {
      success: true;
      pending: true;
      policyId: string;
      requestId: string;
    }
  | {
      success: true;
      pending: false;
      policyId: string;
      newExpiryDate: string | null;
      certificateUrl: string | null;
    };

export class InsuranceRenewalError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'InsuranceRenewalError';
    this.status = status;
  }
}

export const BLOCKED_RENEWAL_STATUSES = new Set([
  'cancelled',
  'expired',
  'processing',
  'failed',
]);

export async function markPendingRenewalFailed(
  supabase: SupabaseClient,
  policyId: string,
  merchantId: string,
  idempotencyKey: string
) {
  await supabase
    .from('order_insurance_policies')
    .update({
      last_renewal_status: 'failed',
      updated_at: new Date().toISOString(),
    })
    .eq('id', policyId)
    .eq('merchant_id', merchantId)
    .eq('last_renewal_idempotency_key', idempotencyKey)
    .eq('last_renewal_status', 'pending');
}

export function replayStoredRenewal(
  policy: RenewalPolicyRow
): RenewMerchantPolicyResult {
  if (policy.last_renewal_status === 'completed') {
    return {
      success: true,
      pending: false,
      policyId: policy.id,
      newExpiryDate: policy.policy_expiry_date,
      certificateUrl: policy.certificate_url,
    };
  }
  if (
    policy.last_renewal_status === 'pending' &&
    policy.last_renewal_request_id
  ) {
    return {
      success: true,
      pending: true,
      policyId: policy.id,
      requestId: policy.last_renewal_request_id,
    };
  }
  if (policy.last_renewal_status === 'pending') {
    throw new InsuranceRenewalError(
      'A renewal request with this idempotencyKey is already in progress.',
      409
    );
  }
  throw new InsuranceRenewalError(
    'The renewal attempt for this idempotency key failed at MyCover. Submit a new idempotencyKey to retry.',
    502
  );
}

export async function reconcilePendingRenewalRace(
  supabase: SupabaseClient,
  policyId: string,
  merchantId: string,
  requestId: string
): Promise<RenewMerchantPolicyResult> {
  const { data: reconciled } = await supabase
    .from('order_insurance_policies')
    .select(
      'policy_expiry_date, certificate_url, last_renewal_status, last_renewal_request_id'
    )
    .eq('id', policyId)
    .eq('merchant_id', merchantId)
    .maybeSingle<{
      policy_expiry_date: string | null;
      certificate_url: string | null;
      last_renewal_status: string | null;
      last_renewal_request_id: string | null;
    }>();

  if (reconciled?.last_renewal_status === 'completed') {
    return {
      success: true,
      pending: false,
      policyId,
      newExpiryDate: reconciled.policy_expiry_date,
      certificateUrl: reconciled.certificate_url,
    };
  }
  if (reconciled?.last_renewal_status === 'failed') {
    throw new InsuranceRenewalError(
      'The renewal attempt failed at MyCover.',
      502
    );
  }
  return { success: true, pending: true, policyId, requestId };
}
