import type { SupabaseClient } from '@supabase/supabase-js';
import { getMyCoverGadgetProductId } from '@/lib/insurance/config';
import {
  createMyCoverClient,
  MyCoverError,
  type MyCoverPolicy,
} from '@/lib/mycover';
import {
  BLOCKED_RENEWAL_STATUSES,
  InsuranceRenewalError,
  isDefinitiveProviderRejection,
  markPendingRenewalFailed,
  type RenewalPolicyRow,
  type RenewMerchantPolicyResult,
  reconcilePendingRenewalRace,
  replayStoredRenewal,
} from './insurance-renewal-helpers';

export { InsuranceRenewalError, type RenewMerchantPolicyResult };

const FAILED_PROVIDER_STATUSES = new Set([
  'failed',
  'rejected',
  'error',
  'cancelled',
]);

/**
 * Computes a MyCover v2 renewal quote or initiates policy renewal for a
 * merchant-owned policy via `POST /v2/products/renew/:policy_id`.
 */
export async function renewMerchantInsurancePolicy(
  supabase: SupabaseClient,
  merchantId: string,
  options: { policyId: string; previewOnly?: boolean; idempotencyKey?: string }
): Promise<RenewMerchantPolicyResult> {
  const { data: policy, error } = await supabase
    .from('order_insurance_policies')
    .select(
      'id, merchant_id, mycover_policy_id, mycover_product_id, mycover_policy_number, mycover_request_id, status, policy_expiry_date, certificate_url, coverage_amount, premium_amount, last_renewal_idempotency_key, last_renewal_status, last_renewal_request_id'
    )
    .eq('id', options.policyId)
    .eq('merchant_id', merchantId)
    .maybeSingle<RenewalPolicyRow>();

  if (error) throw new InsuranceRenewalError(error.message, 500);
  if (!policy) throw new InsuranceRenewalError('Policy not found', 404);
  if (!policy.mycover_policy_id) {
    throw new InsuranceRenewalError(
      'Policy has no MyCover policy ID to renew.',
      400
    );
  }

  const normalizedStatus = (policy.status ?? '').toLowerCase();
  if (BLOCKED_RENEWAL_STATUSES.has(normalizedStatus)) {
    throw new InsuranceRenewalError(
      `Policies in "${normalizedStatus}" state cannot be renewed.`,
      409
    );
  }

  const myCover = createMyCoverClient();
  if (!myCover) {
    throw new InsuranceRenewalError(
      'MyCover client is not configured on the server.',
      503
    );
  }

  const productId = policy.mycover_product_id || getMyCoverGadgetProductId();
  const value =
    typeof policy.coverage_amount === 'number' && policy.coverage_amount > 0
      ? policy.coverage_amount
      : undefined;

  if (options.previewOnly) {
    const quote = await myCover.computePrice({
      product_id: productId,
      policy_id: policy.mycover_policy_id,
      ...(value ? { value } : {}),
    });
    const rawPremium = quote.premium ?? quote.amount ?? quote.total;
    const numeric = rawPremium != null ? Number(rawPremium) : Number.NaN;
    return {
      success: true,
      previewOnly: true,
      policyId: policy.id,
      estimatedPremium: Number.isFinite(numeric)
        ? numeric
        : policy.premium_amount,
    };
  }

  const idempotencyKey = options.idempotencyKey?.trim();
  if (!idempotencyKey) {
    throw new InsuranceRenewalError(
      'An idempotencyKey is required to renew a policy safely.',
      400
    );
  }

  let alreadyReservedForKey = false;
  if (policy.last_renewal_idempotency_key === idempotencyKey) {
    const replayed = replayStoredRenewal(policy);
    if (replayed) return replayed;
    alreadyReservedForKey = true;
  } else if (policy.last_renewal_status === 'pending') {
    throw new InsuranceRenewalError(
      'A renewal request is already pending for this policy.',
      409
    );
  }

  if (!alreadyReservedForKey) {
    const { data: reserved, error: reserveErr } = await supabase
      .from('order_insurance_policies')
      .update({
        last_renewal_idempotency_key: idempotencyKey,
        last_renewal_status: 'pending',
        last_renewal_request_id: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', policy.id)
      .eq('merchant_id', merchantId)
      .or('last_renewal_status.is.null,last_renewal_status.neq.pending')
      .select('id')
      .maybeSingle<{ id: string }>();
    if (reserveErr) throw new InsuranceRenewalError(reserveErr.message, 500);
    if (!reserved) {
      throw new InsuranceRenewalError(
        'A renewal request is already pending for this policy.',
        409
      );
    }
  }

  let response: Awaited<ReturnType<typeof myCover.renewPolicy>>;
  try {
    response = await myCover.renewPolicy(
      policy.mycover_policy_id,
      {
        ...(policy.mycover_policy_number
          ? { policy_number: policy.mycover_policy_number }
          : {}),
        product_id: productId,
        ...(value ? { value } : {}),
      },
      idempotencyKey
    );
  } catch (err) {
    if (isDefinitiveProviderRejection(err)) {
      await markPendingRenewalFailed(
        supabase,
        policy.id,
        merchantId,
        idempotencyKey
      );
    }
    if (err instanceof MyCoverError) {
      throw new InsuranceRenewalError(err.message, err.status || 502);
    }
    throw err;
  }

  const providerStatus =
    typeof response.status === 'string'
      ? response.status.trim().toLowerCase()
      : '';
  if (FAILED_PROVIDER_STATUSES.has(providerStatus)) {
    await markPendingRenewalFailed(
      supabase,
      policy.id,
      merchantId,
      idempotencyKey
    );
    throw new InsuranceRenewalError(
      'MyCover rejected the policy renewal request.',
      502
    );
  }

  const renewedPolicy: Partial<MyCoverPolicy> = response.policy ?? response;
  const newExpiryDate = renewedPolicy.expiration_date ?? null;
  const certificateUrl = renewedPolicy.certificate_url ?? null;

  if (newExpiryDate || renewedPolicy.is_active) {
    const expiryAdvanced = Boolean(
      newExpiryDate && newExpiryDate !== policy.policy_expiry_date
    );
    const { error: updateErr } = await supabase
      .from('order_insurance_policies')
      .update({
        status: 'active',
        ...(newExpiryDate ? { policy_expiry_date: newExpiryDate } : {}),
        ...(expiryAdvanced ? { expiry_reminder_sent_at: null } : {}),
        ...(certificateUrl ? { certificate_url: certificateUrl } : {}),
        last_renewal_idempotency_key: idempotencyKey,
        last_renewal_status: 'completed',
        last_renewal_request_id: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', policy.id)
      .eq('merchant_id', merchantId)
      .eq('last_renewal_idempotency_key', idempotencyKey);
    if (updateErr) throw new InsuranceRenewalError(updateErr.message, 500);
    return {
      success: true,
      pending: false,
      policyId: policy.id,
      newExpiryDate,
      certificateUrl,
    };
  }

  const requestId =
    response.request_id?.trim() || response.reference_id?.trim() || null;
  if (!requestId) {
    await markPendingRenewalFailed(
      supabase,
      policy.id,
      merchantId,
      idempotencyKey
    );
    throw new InsuranceRenewalError(
      'MyCover returned an incomplete renewal response without a policy update or request reference.',
      502
    );
  }

  const { data: updatedPending, error: asyncUpdateErr } = await supabase
    .from('order_insurance_policies')
    .update({
      ...(!policy.mycover_request_id && response.request_id?.trim()
        ? { mycover_request_id: response.request_id.trim() }
        : {}),
      last_renewal_idempotency_key: idempotencyKey,
      last_renewal_status: 'pending',
      last_renewal_request_id: requestId,
      updated_at: new Date().toISOString(),
    })
    .eq('id', policy.id)
    .eq('merchant_id', merchantId)
    .eq('last_renewal_idempotency_key', idempotencyKey)
    .eq('last_renewal_status', 'pending')
    .select('id')
    .maybeSingle<{ id: string }>();
  if (asyncUpdateErr) {
    throw new InsuranceRenewalError(asyncUpdateErr.message, 500);
  }

  if (!updatedPending) {
    return reconcilePendingRenewalRace(
      supabase,
      policy.id,
      merchantId,
      requestId
    );
  }

  return {
    success: true,
    pending: true,
    policyId: policy.id,
    requestId,
  };
}
