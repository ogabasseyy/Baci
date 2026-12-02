import {
  type AgentApprovalToolName,
  type ApprovalDiffField,
  type ApprovalProposalOutput,
  MERCHANT_AGENT_CONTRACT_VERSION,
} from '@baci/shared/contracts';
import type { MerchantAgentAuthContext } from './auth-context';
import {
  formatUtcTimestampForProof,
  signMerchantAgentServerProof,
} from './server-proof';

const DEFAULT_APPROVAL_TTL_MS = 10 * 60 * 1000;

export interface CreateApprovalParams {
  toolName: AgentApprovalToolName;
  args: Record<string, unknown>;
  expectedState: Record<string, unknown>;
  displayedDiff: ApprovalDiffField[];
  title: string;
  summary: string;
  severity: 'normal' | 'warning' | 'destructive';
  targetLabel: string;
  targetId: string;
  warnings?: string[];
  ttlMs?: number;
}

export async function createMerchantAgentApproval(
  ctx: MerchantAgentAuthContext,
  params: CreateApprovalParams
): Promise<ApprovalProposalOutput> {
  const expiresAt = new Date(
    Date.now() + (params.ttlMs ?? DEFAULT_APPROVAL_TTL_MS)
  );
  const expiresAtIso = formatUtcTimestampForProof(expiresAt);

  const serverProof = signMerchantAgentServerProof({
    action: 'create_approval',
    merchantId: ctx.merchantId,
    userId: ctx.userId,
    payload: {
      args_json: params.args,
      displayed_diff_json: params.displayedDiff,
      expected_state_json: params.expectedState,
      expires_at: expiresAtIso,
      tool_name: params.toolName,
    },
  });

  const { data, error } = await ctx.supabase.rpc(
    'create_merchant_agent_approval',
    {
      p_merchant_id: ctx.merchantId,
      p_tool_name: params.toolName,
      p_args_json: params.args,
      p_expected_state_json: params.expectedState,
      p_displayed_diff_json: params.displayedDiff,
      p_expires_at: expiresAtIso,
      p_server_proof: serverProof,
    }
  );

  if (error) {
    throw new Error(`Approval creation failed: ${error.message}`);
  }

  const row = (data ?? {}) as { approval_id?: string; expires_at?: string };
  if (!row.approval_id) {
    throw new Error('Approval RPC returned no approval_id');
  }

  return {
    contractVersion: MERCHANT_AGENT_CONTRACT_VERSION,
    approvalId: row.approval_id,
    toolName: params.toolName,
    title: params.title,
    summary: params.summary,
    severity: params.severity,
    targetLabel: params.targetLabel,
    targetId: params.targetId,
    diff: params.displayedDiff,
    warnings: params.warnings,
    expiresAt: row.expires_at ?? expiresAtIso,
  };
}
