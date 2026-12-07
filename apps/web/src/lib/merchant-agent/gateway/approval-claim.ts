import type { CapabilityDescriptor } from '@baci/shared/contracts';
import type { MerchantAgentAuthContext } from '../auth-context';
import { signMerchantAgentServerProof } from '../server-proof';

export type ApprovalClaimResult =
  | { claimed: true }
  | {
      claimed: false;
      code: 'APPROVAL_VERIFICATION_FAILED' | 'CAPABILITY_VERSION_MISMATCH';
      message: string;
    };

/**
 * Atomically claims a pending approval row (`pending` -> `executing`) scoped to
 * `merchant_id` and `user_id` via server-proof-verified SQL RPC, preventing
 * concurrent or repeated execution of a single approval.
 */
export async function claimGatewayApproval(
  ctx: MerchantAgentAuthContext,
  approvalId: string,
  capability: CapabilityDescriptor
): Promise<ApprovalClaimResult> {
  const serverProof = signMerchantAgentServerProof({
    action: 'gateway_claim_approval',
    merchantId: ctx.merchantId,
    userId: ctx.userId,
    payload: {
      approval_id: approvalId,
      capability_id: capability.id,
      expected_version: capability.version,
      merchant_id: ctx.merchantId,
    },
  });

  const { data, error } = await ctx.supabase.rpc(
    'claim_merchant_agent_approval_for_gateway',
    {
      p_merchant_id: ctx.merchantId,
      p_approval_id: approvalId,
      p_capability_id: capability.id,
      p_expected_version: capability.version,
      p_server_proof: serverProof,
    }
  );

  if (error) {
    return {
      claimed: false,
      code: 'APPROVAL_VERIFICATION_FAILED',
      message: 'Could not claim approval record server-side.',
    };
  }

  const row = (data ?? {}) as { claimed?: boolean; reason?: string };
  if (row.claimed === true) {
    return { claimed: true };
  }
  if (row.reason === 'version_mismatch') {
    return {
      claimed: false,
      code: 'CAPABILITY_VERSION_MISMATCH',
      message: `Stored approval version does not match capability "${capability.id}" v${capability.version}.`,
    };
  }
  return {
    claimed: false,
    code: 'APPROVAL_VERIFICATION_FAILED',
    message: `Approval "${approvalId}" could not be claimed (${row.reason ?? 'invalid'}).`,
  };
}

/**
 * Finalizes a claimed gateway approval (`executing` -> `consumed` or `failed`).
 */
export async function finalizeGatewayApproval(
  ctx: MerchantAgentAuthContext,
  approvalId: string,
  outcome: 'consumed' | 'failed'
): Promise<boolean> {
  const serverProof = signMerchantAgentServerProof({
    action: 'gateway_finalize_approval',
    merchantId: ctx.merchantId,
    userId: ctx.userId,
    payload: {
      approval_id: approvalId,
      merchant_id: ctx.merchantId,
      outcome,
    },
  });

  const { data, error } = await ctx.supabase.rpc(
    'finalize_merchant_agent_approval_for_gateway',
    {
      p_merchant_id: ctx.merchantId,
      p_approval_id: approvalId,
      p_outcome: outcome,
      p_server_proof: serverProof,
    }
  );

  if (error) return false;
  return (data as { finalized?: boolean } | null)?.finalized === true;
}
