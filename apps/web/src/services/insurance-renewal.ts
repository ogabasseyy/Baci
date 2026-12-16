import type { SupabaseClient } from '@supabase/supabase-js';
import { getMyCoverGadgetProductId } from '@/lib/insurance/config';
import {
  createMyCoverClient,
  MyCoverError,
  type MyCoverPolicy,
} from '@/lib/mycover';

interface RenewalPolicyRow {
  id: string;
  merchant_id: string;
  mycover_policy_id: string | null;
  mycover_product_id: string | null;
  mycover_policy_number: string | null;
  mycover_request_id: string | null;
  status: string | null;
  policy_expiry_date: string | null;
  coverage_amount: number | null;
  premium_amount: number | null;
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

const BLOCKED_RENEWAL_STATUSES = new Set([
  'cancelled',
  'expired',
  'processing',
  'failed',
]);

/**
 * Computes a MyCover v2 renewal quote or initiates policy renewal for a
 * merchant-owned policy via `POST /v2/products/renew/:policy_id`.
 */
export async function renewMerchantInsurancePolicy(
  supabase: SupabaseClient,
  merchantId: string,
  options: { policyId: string; previewOnly?: boolean }
): Promise<RenewMerchantPolicyResult> {
  const { data: policy, error } = await supabase
    .from('order_insurance_policies')
    .select(
      'id, merchant_id, mycover_policy_id, mycover_product_id, mycover_policy_number, mycover_request_id, status, policy_expiry_date, coverage_amount, premium_amount'
    )
    .eq('id', options.policyId)
    .eq('merchant_id', merchantId)
    .maybeSingle<RenewalPolicyRow>();

  if (error) {
    throw new InsuranceRenewalError(error.message, 500);
  }
  if (!policy) {
    throw new InsuranceRenewalError('Policy not found', 404);
  }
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

  const idempotencyKey = `renew-${policy.id}-${policy.policy_expiry_date?.slice(0, 10) ?? 'current'}`;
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
    if (err instanceof MyCoverError) {
      throw new InsuranceRenewalError(err.message, err.status || 502);
    }
    throw err;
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
        updated_at: new Date().toISOString(),
      })
      .eq('id', policy.id)
      .eq('merchant_id', merchantId);
    if (updateErr) {
      throw new InsuranceRenewalError(updateErr.message, 500);
    }
    return {
      success: true,
      pending: false,
      policyId: policy.id,
      newExpiryDate,
      certificateUrl,
    };
  }

  const requestId = response.request_id || response.reference_id || 'pending';
  const { error: asyncUpdateErr } = await supabase
    .from('order_insurance_policies')
    .update({
      ...(!policy.mycover_request_id && response.request_id
        ? { mycover_request_id: response.request_id }
        : {}),
      updated_at: new Date().toISOString(),
    })
    .eq('id', policy.id)
    .eq('merchant_id', merchantId);
  if (asyncUpdateErr) {
    throw new InsuranceRenewalError(asyncUpdateErr.message, 500);
  }

  return {
    success: true,
    pending: true,
    policyId: policy.id,
    requestId,
  };
}
