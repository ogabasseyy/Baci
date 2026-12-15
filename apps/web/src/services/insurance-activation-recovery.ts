import type { SupabaseClient } from '@supabase/supabase-js';
import { createMyCoverClient } from '@/lib/mycover';
import {
  type ActivateInsuranceResult,
  type ClaimRpcResult,
  InsuranceActivationError,
} from './insurance-activation-prep';
import {
  assertActivationServerProofReady,
  resolveExistingActivationClaim,
} from './insurance-activation-provider';

interface ReconcilablePolicyRow {
  id: string;
  status: string | null;
  source: string | null;
  mycover_reference_id: string | null;
  mycover_request_id: string | null;
  mycover_policy_id: string | null;
  mycover_policy_number: string | null;
  inspection_link: string | null;
  claim_link: string | null;
  activation_failure_reason: string | null;
}

/**
 * Reconciles an existing customer activation reservation that already has a
 * stored provider request ID by polling MyCover without initiating a new
 * purchase or requiring another photo upload.
 */
export async function reconcileCustomerInsurancePolicy({
  supabase,
  policyId,
  pollIntervalsMs,
}: {
  supabase: SupabaseClient;
  policyId: string;
  pollIntervalsMs?: number[];
}): Promise<ActivateInsuranceResult> {
  const { data: row, error } = await supabase
    .from('order_insurance_policies')
    .select(
      'id, status, source, mycover_reference_id, mycover_request_id, mycover_policy_id, mycover_policy_number, inspection_link, claim_link, activation_failure_reason'
    )
    .eq('id', policyId)
    .maybeSingle<ReconcilablePolicyRow>();

  if (error) {
    throw new InsuranceActivationError(
      'Unable to load insurance policy status right now.',
      500,
      'POLICY_LOOKUP_FAILED'
    );
  }

  if (!row) {
    throw new InsuranceActivationError(
      'Insurance policy not found.',
      404,
      'POLICY_NOT_FOUND'
    );
  }

  const normalizedStatus = String(row.status ?? '').toLowerCase();
  const requestId = row.mycover_request_id?.trim() || null;
  const needsProviderMetadata =
    normalizedStatus === 'active' && !row.mycover_policy_id?.trim();
  const needsReconcile =
    row.source === 'customer_activation' &&
    Boolean(requestId) &&
    (normalizedStatus === 'processing' || needsProviderMetadata);

  if (!needsReconcile) {
    return {
      policyId: row.id,
      status:
        normalizedStatus === 'active'
          ? 'active'
          : normalizedStatus === 'failed'
            ? 'failed'
            : 'processing',
      policyNumber: row.mycover_policy_number ?? null,
      inspectionLink: row.inspection_link ?? null,
      claimLink: row.claim_link ?? null,
      failureReason: row.activation_failure_reason ?? null,
      alreadyExisted: true,
    };
  }

  const myCover = createMyCoverClient();
  if (!myCover) {
    throw new InsuranceActivationError(
      'Insurance provider is temporarily unavailable. Please try again shortly.',
      503,
      'PROVIDER_UNAVAILABLE'
    );
  }

  const existingReferenceId =
    row.mycover_reference_id?.trim() || `baci-act-${row.id}`;
  await assertActivationServerProofReady(supabase, existingReferenceId);

  const claim: ClaimRpcResult = {
    already_exists: true,
    policy_id: row.id,
    status: normalizedStatus,
    mycover_reference_id: existingReferenceId,
    mycover_request_id: requestId,
    mycover_policy_id: row.mycover_policy_id,
    inspection_link: row.inspection_link,
    claim_link: row.claim_link,
  };

  return resolveExistingActivationClaim(
    supabase,
    myCover,
    claim,
    pollIntervalsMs ?? [0]
  );
}
