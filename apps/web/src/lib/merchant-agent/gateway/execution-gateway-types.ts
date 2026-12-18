import type {
  CapabilityDescriptor,
  CapabilitySurface,
  DataExposurePolicy,
} from '@baci/shared/contracts';
import type { ClaimedGatewayApproval } from './approval-claim';

export interface GatewayExecutionContext {
  /** Authoritative execution arguments: server-sealed `claimedApproval.args` when an approval is claimed, otherwise `request.args ?? {}`. */
  args: Record<string, unknown>;
  /** Server-verified branch ID owned by `ctx.merchantId`, or `null` if unscoped. */
  branchId: string | null;
  claimedApproval?: ClaimedGatewayApproval;
  outputPolicy: DataExposurePolicy;
  /** Cooperative deadline signal aborted before SQL lease/reservation expiry. */
  signal: AbortSignal;
  /** Call immediately before committing a side effect to fail fast if the deadline elapsed. */
  throwIfAborted: () => void;
  /** Call at the exact commit point of an external side effect so subsequent throws mark `delivery_uncertain`. */
  markSideEffectCommitted: () => void;
  /** Deterministic provider-side idempotency key derived from approvalId or client idempotencyKey for at-least-once safety. */
  providerIdempotencyKey: string | null;
}

export interface GatewayExecutionRequest<TResult> {
  capabilityId: string;
  surface: CapabilitySurface;
  /** Execution arguments; hashed gateway-side against `claimedApproval.args_hash` when `approvalId` is present. */
  args?: Record<string, unknown>;
  branchId?: string | null;
  /** Server-sealed approval ID atomically claimed (`pending` -> `executing`) before execution. */
  approvalId?: string | null;
  approvedCapabilityVersion?: number;
  /** Optional expected SHA-256 args_hash bound to the claimed approval. */
  expectedArgsHash?: string;
  /** Required whenever `descriptor.idempotency === 'client_key'`. */
  idempotencyKey?: string;
  /** Optional execution deadline (ms); capped at 240_000ms (< 5-min SQL lease). */
  executionDeadlineMs?: number;
  /** Optional expected-state verifier for claimed approvals; returning false marks the approval `stale` before execution. */
  verifyExpectedState?: (
    expectedState: Record<string, unknown>
  ) => Promise<boolean> | boolean;
  onSideEffectStarted?: () => void;
  /** Optional actual metered cost resolver (clamped to [0, reservedMicros]). */
  resolveActualCostMicros?: (result: TResult) => number;
  /** Required when `descriptor.emitsEvents.length > 0`; must declare a registered eventType. */
  outboxEvent?: {
    eventType: string;
    aggregateType: string;
    resolveAggregateId: (result: TResult) => string;
    resolvePayload: (result: TResult) => Record<string, unknown>;
  };
  execute: (
    descriptor: CapabilityDescriptor,
    execCtx: GatewayExecutionContext
  ) => Promise<TResult>;
}

export type GatewayExecutionResult<TResult> =
  | {
      ok: true;
      capabilityId: string;
      capabilityVersion: number;
      outputPolicy: DataExposurePolicy;
      spendReconciled: boolean;
      outboxEmitted: boolean;
      data: TResult;
    }
  | {
      ok: false;
      code:
        | 'UNKNOWN_CAPABILITY'
        | 'SURFACE_NOT_ENABLED'
        | 'INSUFFICIENT_PERMISSION'
        | 'STEP_UP_AUTH_REQUIRED'
        | 'SCOPED_OAUTH_REQUIRED'
        | 'APPROVAL_REQUIRED'
        | 'APPROVAL_VERIFICATION_FAILED'
        | 'APPROVAL_ARGS_MISMATCH'
        | 'APPROVAL_STATE_STALE'
        | 'CAPABILITY_VERSION_REQUIRED'
        | 'CAPABILITY_VERSION_MISMATCH'
        | 'IDEMPOTENCY_KEY_REQUIRED'
        | 'INVALID_BRANCH_ID'
        | 'BRANCH_NOT_OWNED'
        | 'MISSING_REQUIRED_OUTBOX_EVENT'
        | 'UNDECLARED_OUTBOX_EVENT'
        | 'INVALID_OUTBOX_PAYLOAD'
        | 'BUDGET_EXCEEDED'
        | 'EMERGENCY_KILL_SWITCH'
        | 'BYOK_KEY_REQUIRED'
        | 'IDEMPOTENT_REPLAY_ALREADY_EXECUTED'
        | 'IDEMPOTENT_REPLAY_IN_PROGRESS'
        | 'SPEND_CHECK_UNAVAILABLE'
        | 'EXECUTION_DEADLINE_EXCEEDED'
        | 'POST_COMMIT_FINALIZATION_FAILED';
      message: string;
      deepLinkPath?: string;
    };
