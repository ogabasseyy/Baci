import { createHmac } from 'node:crypto';
import { getInsuranceActivationFinalizeHmacSecret } from '@/lib/insurance/config';

export const INSURANCE_ACTIVATION_SERVER_PROOF_VERSION =
  'insurance-activation-finalize:v1';

export const INSURANCE_ACTIVATION_PREFLIGHT_POLICY_ID =
  '00000000-0000-0000-0000-000000000000';

export interface InsuranceActivationServerProofInput {
  policyId: string;
  status: 'preflight' | 'processing' | 'active' | 'failed' | 'merchant_failed';
  referenceId: string;
  mycoverRequestId?: string;
  mycoverPolicyId?: string;
  mycoverPolicyNumber?: string;
  mycoverPurchaseId?: string;
  mycoverCustomerId?: string;
  premiumAmount?: number;
  policyStartDate?: string;
  policyExpiryDate?: string;
  certificateUrl?: string;
  failureReason?: string;
  mycoverProviderReferenceId?: string;
  issuedAt?: string;
  secret?: string;
}

function normalizeUtcIsoSecond(value?: string): string {
  const trimmed = value?.trim();
  if (!trimmed) return '';
  const date = new Date(trimmed);
  if (Number.isNaN(date.getTime())) return '';
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function formatCanonicalPremium(value?: number): string {
  if (typeof value !== 'number' || !Number.isFinite(value) || value === 0) {
    return '';
  }
  return value.toFixed(2);
}

/**
 * Signs Option B activation finalization payloads using
 * `INSURANCE_ACTIVATION_FINALIZE_HMAC_SECRET` so
 * `finalize_customer_insurance_activation` refuses unattested customer RPC calls.
 */
export function createInsuranceActivationServerProof(
  input: InsuranceActivationServerProofInput
): Record<string, string> {
  const secret = input.secret ?? getInsuranceActivationFinalizeHmacSecret();
  if (!secret) {
    throw new Error(
      'INSURANCE_ACTIVATION_FINALIZE_HMAC_SECRET is not configured'
    );
  }
  const issuedAt = input.issuedAt ?? new Date().toISOString();

  const canonical = [
    INSURANCE_ACTIVATION_SERVER_PROOF_VERSION,
    input.policyId,
    input.status,
    input.referenceId.trim(),
    input.mycoverRequestId?.trim() ?? '',
    input.mycoverPolicyId?.trim() ?? '',
    input.mycoverPolicyNumber?.trim() ?? '',
    input.mycoverPurchaseId?.trim() ?? '',
    input.mycoverCustomerId?.trim() ?? '',
    formatCanonicalPremium(input.premiumAmount),
    normalizeUtcIsoSecond(input.policyStartDate),
    normalizeUtcIsoSecond(input.policyExpiryDate),
    input.certificateUrl?.trim() ?? '',
    input.failureReason?.trim() ?? '',
    input.mycoverProviderReferenceId?.trim() ?? '',
    issuedAt,
  ].join('\n');

  const signature = createHmac('sha256', secret)
    .update(canonical)
    .digest('hex');

  return {
    version: INSURANCE_ACTIVATION_SERVER_PROOF_VERSION,
    issued_at: issuedAt,
    signature,
  };
}

/**
 * Signs a domain-separated preflight proof (`status: 'preflight'`) used to
 * verify Vault `service_role_key` alignment before claiming or calling MyCover.
 */
export function createInsuranceActivationPreflightProof(
  referenceId: string,
  options?: {
    issuedAt?: string;
    secret?: string;
  }
): Record<string, string> {
  return createInsuranceActivationServerProof({
    policyId: INSURANCE_ACTIVATION_PREFLIGHT_POLICY_ID,
    status: 'preflight',
    referenceId,
    issuedAt: options?.issuedAt,
    secret: options?.secret,
  });
}

/**
 * Signs a domain-separated merchant claim failure proof (`status: 'merchant_failed'`)
 * so `fail_merchant_insurance_claim` requires server attestation before releasing a
 * processing `merchant_confirm` row.
 */
export function createMerchantClaimFailureServerProof(input: {
  orderId: string;
  referenceId: string;
  failureReason: string;
  issuedAt?: string;
  secret?: string;
}): Record<string, string> {
  return createInsuranceActivationServerProof({
    policyId: input.orderId,
    status: 'merchant_failed',
    referenceId: input.referenceId,
    failureReason: input.failureReason,
    issuedAt: input.issuedAt,
    secret: input.secret,
  });
}
