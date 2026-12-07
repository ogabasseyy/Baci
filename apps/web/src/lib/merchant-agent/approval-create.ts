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
const MAX_TITLE_LENGTH = 140;
const MAX_SUMMARY_LENGTH = 400;
const MAX_TARGET_LABEL_LENGTH = 120;
const MAX_DIFF_LABEL_LENGTH = 60;
const MAX_DIFF_VALUE_LENGTH = 240;
const MAX_WARNING_LENGTH = 240;

function boundDisplayText(value: string, maxLength: number): string {
  const trimmed = value.trim();
  if (trimmed.length <= maxLength) return trimmed;
  return `${trimmed.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
}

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

  const boundedDiff: ApprovalDiffField[] = params.displayedDiff
    .slice(0, 12)
    .map((field) => ({
      label: boundDisplayText(field.label, MAX_DIFF_LABEL_LENGTH),
      before: boundDisplayText(field.before, MAX_DIFF_VALUE_LENGTH),
      after: boundDisplayText(field.after, MAX_DIFF_VALUE_LENGTH),
    }));
  const boundedTitle = boundDisplayText(params.title, MAX_TITLE_LENGTH);
  const boundedSummary = boundDisplayText(params.summary, MAX_SUMMARY_LENGTH);
  const boundedTargetLabel = boundDisplayText(
    params.targetLabel,
    MAX_TARGET_LABEL_LENGTH
  );
  const boundedWarnings = params.warnings
    ?.slice(0, 6)
    .map((warning) => boundDisplayText(warning, MAX_WARNING_LENGTH));

  const serverProof = signMerchantAgentServerProof({
    action: 'create_approval',
    merchantId: ctx.merchantId,
    userId: ctx.userId,
    payload: {
      args_json: params.args,
      displayed_diff_json: boundedDiff,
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
      p_displayed_diff_json: boundedDiff,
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
    title: boundedTitle,
    summary: boundedSummary,
    severity: params.severity,
    targetLabel: boundedTargetLabel,
    targetId: params.targetId,
    diff: boundedDiff,
    warnings: boundedWarnings,
    expiresAt: row.expires_at ?? expiresAtIso,
  };
}
