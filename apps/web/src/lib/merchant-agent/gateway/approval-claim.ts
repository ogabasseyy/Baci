import type {
  CapabilityDescriptor,
  DomainOutboxEvent,
} from '@baci/shared/contracts';
import { logger } from '@/lib/logger';
import type { MerchantAgentAuthContext } from '../auth-context';
import {
  hashMerchantAgentPayload,
  signMerchantAgentServerProof,
} from '../server-proof';

export interface ClaimedGatewayApproval {
  approvalId: string;
  leaseToken: string;
  capabilityVersion: number;
  args: Record<string, unknown>;
  argsHash: string;
  expectedState: Record<string, unknown>;
}

export type ApprovalClaimResult =
  | { claimed: true; approval: ClaimedGatewayApproval }
  | {
      claimed: false;
      code:
        | 'APPROVAL_VERIFICATION_FAILED'
        | 'CAPABILITY_VERSION_MISMATCH'
        | 'APPROVAL_ARGS_MISMATCH';
      message: string;
    };

/**
 * Atomically claims a pending approval row (`pending` -> `executing`) scoped to
 * `merchant_id` and `user_id` via server-proof-verified SQL RPC, binding to
 * capability version and optional `expectedArgsHash`, and returning the sealed
 * `args_json` and `expected_state_json` for execution.
 */
export async function claimGatewayApproval(
  ctx: MerchantAgentAuthContext,
  approvalId: string,
  capability: CapabilityDescriptor,
  expectedArgsHash: string
): Promise<ApprovalClaimResult> {
  const normalizedExpectedHash = expectedArgsHash.trim();
  if (!normalizedExpectedHash) {
    return {
      claimed: false,
      code: 'APPROVAL_ARGS_MISMATCH',
      message: `Approval "${approvalId}" requires a non-empty expectedArgsHash bound to sealed args.`,
    };
  }
  const serverProof = signMerchantAgentServerProof({
    action: 'gateway_claim_approval',
    merchantId: ctx.merchantId,
    userId: ctx.userId,
    payload: {
      approval_id: approvalId,
      capability_id: capability.id,
      expected_args_hash: normalizedExpectedHash,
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
      p_expected_args_hash: normalizedExpectedHash,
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

  const row = (data ?? {}) as {
    claimed?: boolean;
    reason?: string;
    approval_id?: string;
    lease_token?: string;
    capability_version?: number;
    args_json?: Record<string, unknown>;
    args_hash?: string;
    expected_state_json?: Record<string, unknown>;
  };

  if (row.claimed === true) {
    if (!row.lease_token) {
      return {
        claimed: false,
        code: 'APPROVAL_VERIFICATION_FAILED',
        message: 'Approval claim succeeded without a fencing lease token.',
      };
    }
    return {
      claimed: true,
      approval: {
        approvalId: row.approval_id ?? approvalId,
        leaseToken: row.lease_token,
        capabilityVersion: row.capability_version ?? capability.version,
        args: row.args_json ?? {},
        argsHash: row.args_hash ?? '',
        expectedState: row.expected_state_json ?? {},
      },
    };
  }
  if (row.reason === 'version_mismatch') {
    return {
      claimed: false,
      code: 'CAPABILITY_VERSION_MISMATCH',
      message: `Stored approval version does not match capability "${capability.id}" v${capability.version}.`,
    };
  }
  if (row.reason === 'args_mismatch') {
    return {
      claimed: false,
      code: 'APPROVAL_ARGS_MISMATCH',
      message: `Execution arguments do not match sealed approval "${approvalId}".`,
    };
  }
  return {
    claimed: false,
    code: 'APPROVAL_VERIFICATION_FAILED',
    message: `Approval "${approvalId}" could not be claimed (${row.reason ?? 'invalid'}).`,
  };
}

/**
 * Finalizes a claimed gateway approval (`executing` -> `pending` | `consumed` | `failed`).
 * When `outcome === 'consumed'` and `outboxEvent` is provided, inserts the outbox
 * event and marks the approval `consumed` inside ONE atomic SQL transaction.
 */
export async function finalizeGatewayApproval(
  ctx: MerchantAgentAuthContext,
  approvalId: string,
  leaseToken: string,
  outcome: 'pending' | 'consumed' | 'failed' | 'delivery_uncertain' | 'stale',
  outboxEvent?: DomainOutboxEvent
): Promise<boolean> {
  const outboxPayload = outboxEvent
    ? {
        aggregate_id: outboxEvent.aggregateId,
        aggregate_type: outboxEvent.aggregateType,
        branch_id: outboxEvent.branchId ?? null,
        capability_id: outboxEvent.capabilityId,
        capability_version: outboxEvent.capabilityVersion,
        event_type: outboxEvent.eventType,
        event_version: outboxEvent.eventVersion,
        payload: outboxEvent.payload,
        surface: outboxEvent.surface,
      }
    : null;

  const serverProof = signMerchantAgentServerProof({
    action: 'gateway_finalize_approval',
    merchantId: ctx.merchantId,
    userId: ctx.userId,
    payload: {
      approval_id: approvalId,
      lease_token: leaseToken,
      merchant_id: ctx.merchantId,
      outbox: outboxPayload,
      outcome,
    },
  });

  const { data, error } = await ctx.supabase.rpc(
    'finalize_merchant_agent_approval_for_gateway',
    {
      p_merchant_id: ctx.merchantId,
      p_approval_id: approvalId,
      p_outcome: outcome,
      p_lease_token: leaseToken,
      p_outbox: outboxPayload,
      p_server_proof: serverProof,
    }
  );

  if (error) return false;
  return (data as { finalized?: boolean } | null)?.finalized === true;
}

export function resolveClaimArgsHash(
  approvalId: string,
  args: Record<string, unknown> | undefined,
  expectedArgsHash: string | undefined
): { ok: true; hash: string } | { ok: false; message: string } {
  const computed = args ? hashMerchantAgentPayload(args) : '';
  const explicit = expectedArgsHash?.trim() ?? '';
  if (computed && explicit && computed !== explicit) {
    return {
      ok: false,
      message: `Request args hash does not match expectedArgsHash for approval "${approvalId}".`,
    };
  }
  const hash = computed || explicit;
  if (!hash) {
    return {
      ok: false,
      message: `Approval "${approvalId}" requires args or expectedArgsHash bound to sealed args.`,
    };
  }
  return { ok: true, hash };
}

export async function finalizeApprovalWithWarning(
  ctx: MerchantAgentAuthContext,
  approval: ClaimedGatewayApproval | undefined,
  outcome: 'pending' | 'failed' | 'delivery_uncertain' | 'stale'
): Promise<void> {
  if (!approval) return;
  const ok = await finalizeGatewayApproval(
    ctx,
    approval.approvalId,
    approval.leaseToken,
    outcome
  );
  if (!ok) {
    logger.warn({
      message: `Failed to mark claimed approval as ${outcome}`,
      merchantId: ctx.merchantId,
      approvalId: approval.approvalId,
    });
  }
}

export const MAX_CLAIMED_EXECUTION_DEADLINE_MS = 240_000;

export class ExecutionDeadlineError extends Error {
  constructor(deadlineMs: number) {
    super(`Execution exceeded ${deadlineMs}ms approval lease deadline`);
    this.name = 'ExecutionDeadlineError';
  }
}

/**
 * Verifies a branch UUID belongs to `ctx.merchantId` before execution so
 * neither read nor write handlers can act on another merchant's branch.
 */
export async function verifyMerchantBranchOwnership(
  ctx: MerchantAgentAuthContext,
  branchId: string
): Promise<boolean> {
  const { data, error } = await ctx.supabase
    .from('branches')
    .select('id')
    .eq('id', branchId)
    .eq('merchant_id', ctx.merchantId)
    .maybeSingle();
  return !error && Boolean(data);
}

/**
 * Cooperative execution deadline (< 5-minute SQL approval lease / 15-minute
 * spend reservation). Aborts `signal` on expiry; handlers MUST check
 * `execCtx.throwIfAborted()` immediately before committing side effects, as JS
 * cannot forcibly terminate a non-cooperative handler that ignores `signal`.
 */
export async function runWithLeaseDeadline<T>(
  deadlineMs: number,
  fn: (signal: AbortSignal) => Promise<T>
): Promise<T> {
  const effectiveMs = Math.min(
    MAX_CLAIMED_EXECUTION_DEADLINE_MS,
    Math.max(1, Math.trunc(deadlineMs))
  );
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const handlerPromise = fn(controller.signal);
  // Prevent late rejections from an orphaned promise after timeout from crashing the process.
  handlerPromise.catch(() => undefined);
  try {
    return await Promise.race([
      handlerPromise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new ExecutionDeadlineError(effectiveMs));
        }, effectiveMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
