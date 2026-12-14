import type { SupabaseClient } from '@supabase/supabase-js';
import {
  createInsuranceActivationPreflightProof,
  createInsuranceActivationServerProof,
} from '@/lib/insurance/activation-server-proof';
import { logger } from '@/lib/logger';
import type { createMyCoverClient, MyCoverPolicy } from '@/lib/mycover';
import {
  type ActivateInsuranceResult,
  type ClaimRpcResult,
  InsuranceActivationError,
} from './insurance-activation-prep';

export interface PolicyLinksRow {
  mycover_policy_number: string | null;
  inspection_link: string | null;
  claim_link: string | null;
  activation_failure_reason: string | null;
}

export async function fetchPolicyLinks(
  supabase: SupabaseClient,
  policyId: string
): Promise<PolicyLinksRow | null> {
  const { data } = await supabase
    .from('order_insurance_policies')
    .select(
      'mycover_policy_number, inspection_link, claim_link, activation_failure_reason'
    )
    .eq('id', policyId)
    .maybeSingle();
  return data;
}

export async function pollRequestOnceOrTwice(
  myCover: NonNullable<ReturnType<typeof createMyCoverClient>>,
  requestId: string,
  pollIntervalsMs = [0, 1000, 1500]
): Promise<
  | { state: 'completed'; policy: MyCoverPolicy }
  | { state: 'failed'; reason: string }
  | { state: 'processing' }
> {
  for (let i = 0; i < pollIntervalsMs.length; i++) {
    const delay = pollIntervalsMs[i] ?? 0;
    if (delay > 0) {
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
    const statusRes = await myCover.getRequestStatus(requestId);
    const policy = statusRes.policy ?? statusRes.data?.policy;
    if (statusRes.status === 'completed' && policy) {
      return { state: 'completed', policy };
    }
    if (statusRes.status === 'failed') {
      return {
        state: 'failed',
        reason:
          statusRes.failure_reason || 'Ogabassey Assurance activation failed.',
      };
    }
  }
  return { state: 'processing' };
}

export async function assertActivationServerProofReady(
  supabase: SupabaseClient,
  referenceId: string
): Promise<void> {
  const preflightProof = createInsuranceActivationPreflightProof(referenceId);
  const { data, error } = await supabase.rpc(
    'verify_insurance_activation_proof_ready',
    {
      p_reference_id: referenceId,
      p_server_proof: preflightProof,
    }
  );

  if (error || data !== true) {
    logger.error({
      message:
        'Insurance activation server proof preflight failed (check Vault service_role_key alignment)',
      error,
      ready: data,
      referenceId,
    });
    throw new InsuranceActivationError(
      'Insurance activation is temporarily unavailable. Please try again shortly.',
      503,
      'ACTIVATION_PROOF_UNAVAILABLE'
    );
  }
}

export async function finalizeCustomerActivationWithProof(
  supabase: SupabaseClient,
  params: {
    policyId: string;
    status: 'processing' | 'active' | 'failed';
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
    swallowError?: boolean;
  }
) {
  const serverProof = createInsuranceActivationServerProof({
    policyId: params.policyId,
    status: params.status,
    referenceId: params.referenceId,
    mycoverRequestId: params.mycoverRequestId,
    mycoverPolicyId: params.mycoverPolicyId,
    mycoverPolicyNumber: params.mycoverPolicyNumber,
    mycoverPurchaseId: params.mycoverPurchaseId,
    mycoverCustomerId: params.mycoverCustomerId,
    premiumAmount: params.premiumAmount,
    policyStartDate: params.policyStartDate,
    policyExpiryDate: params.policyExpiryDate,
    certificateUrl: params.certificateUrl,
    failureReason: params.failureReason,
    mycoverProviderReferenceId: params.mycoverProviderReferenceId,
  });

  const rpcResult = await supabase.rpc(
    'finalize_customer_insurance_activation',
    {
      p_policy_id: params.policyId,
      p_status: params.status,
      p_reference_id: params.referenceId,
      p_mycover_request_id: params.mycoverRequestId,
      p_mycover_policy_id: params.mycoverPolicyId,
      p_mycover_policy_number: params.mycoverPolicyNumber,
      p_mycover_purchase_id: params.mycoverPurchaseId,
      p_mycover_customer_id: params.mycoverCustomerId,
      p_premium_amount: params.premiumAmount,
      p_policy_start_date: params.policyStartDate,
      p_policy_expiry_date: params.policyExpiryDate,
      p_certificate_url: params.certificateUrl,
      p_failure_reason: params.failureReason,
      p_mycover_provider_reference_id: params.mycoverProviderReferenceId,
      p_server_proof: serverProof,
    }
  );

  if (rpcResult.error) {
    logger.error({
      message: 'Failed persisting customer insurance activation state',
      error: rpcResult.error,
      policyId: params.policyId,
      status: params.status,
    });
    if (!params.swallowError) {
      throw new InsuranceActivationError(
        'Unable to record activation state right now. Please try again.',
        500,
        'FINALIZE_FAILED'
      );
    }
  }

  return rpcResult;
}

export async function finalizeCompletedActivation(
  supabase: SupabaseClient,
  policyId: string,
  referenceId: string,
  policy: MyCoverPolicy,
  requestId: string | undefined,
  alreadyExisted: boolean,
  providerReferenceId?: string
): Promise<ActivateInsuranceResult> {
  await finalizeCustomerActivationWithProof(supabase, {
    policyId,
    status: 'active',
    referenceId,
    mycoverRequestId: requestId,
    mycoverProviderReferenceId: providerReferenceId,
    mycoverPolicyId: policy.id,
    mycoverPolicyNumber: policy.policy_number,
    mycoverPurchaseId: policy.purchase_id,
    mycoverCustomerId: policy.customer_id,
    premiumAmount: Number.parseFloat(policy.amount) || undefined,
    policyStartDate: policy.start_date,
    policyExpiryDate: policy.expiration_date,
    certificateUrl: policy.certificate_url ?? undefined,
  });

  const links = await fetchPolicyLinks(supabase, policyId);
  return {
    policyId,
    status: 'active',
    policyNumber: links?.mycover_policy_number ?? policy.policy_number,
    inspectionLink: links?.inspection_link ?? null,
    claimLink: links?.claim_link ?? null,
    alreadyExisted,
  };
}

export async function resolveExistingActivationClaim(
  supabase: SupabaseClient,
  myCover: NonNullable<ReturnType<typeof createMyCoverClient>>,
  claim: ClaimRpcResult,
  pollIntervalsMs?: number[]
): Promise<ActivateInsuranceResult> {
  const existingReferenceId =
    claim.mycover_reference_id?.trim() || `baci-act-${claim.policy_id}`;
  const needsProviderMetadata =
    claim.status === 'active' && !claim.mycover_policy_id?.trim();

  if (
    (claim.status === 'processing' || needsProviderMetadata) &&
    claim.mycover_request_id
  ) {
    try {
      const pollResult = await pollRequestOnceOrTwice(
        myCover,
        claim.mycover_request_id,
        pollIntervalsMs ?? [0]
      );
      if (pollResult.state === 'completed') {
        return finalizeCompletedActivation(
          supabase,
          claim.policy_id,
          existingReferenceId,
          pollResult.policy,
          claim.mycover_request_id,
          true
        );
      }
      if (pollResult.state === 'failed' && !needsProviderMetadata) {
        await finalizeCustomerActivationWithProof(supabase, {
          policyId: claim.policy_id,
          status: 'failed',
          referenceId: existingReferenceId,
          failureReason: pollResult.reason,
        });
        return {
          policyId: claim.policy_id,
          status: 'failed',
          policyNumber: null,
          inspectionLink: null,
          claimLink: null,
          failureReason: pollResult.reason,
          alreadyExisted: true,
        };
      }
    } catch (err) {
      logger.warn({
        message: 'Polling existing policy activation metadata failed',
        error: err,
        policyId: claim.policy_id,
      });
    }
  }

  const existingLinks = await fetchPolicyLinks(supabase, claim.policy_id);
  return {
    policyId: claim.policy_id,
    status:
      claim.status === 'active'
        ? 'active'
        : claim.status === 'failed'
          ? 'failed'
          : 'processing',
    policyNumber: existingLinks?.mycover_policy_number ?? null,
    inspectionLink:
      existingLinks?.inspection_link ?? claim.inspection_link ?? null,
    claimLink: existingLinks?.claim_link ?? claim.claim_link ?? null,
    failureReason: existingLinks?.activation_failure_reason ?? null,
    alreadyExisted: true,
  };
}
