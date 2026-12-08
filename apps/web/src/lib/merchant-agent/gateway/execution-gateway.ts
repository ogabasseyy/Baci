import type {
  CapabilityDescriptor,
  CapabilitySurface,
  DataExposurePolicy,
} from '@baci/shared/contracts';
import { logger } from '@/lib/logger';
import type { MerchantAgentAuthContext } from '../auth-context';
import {
  type ClaimedGatewayApproval,
  claimGatewayApproval,
  finalizeGatewayApproval,
} from './approval-claim';
import { getCapabilityDescriptor } from './capability-registry';
import { emitMerchantAgentOutboxEvent } from './outbox-emitter';
import { applyOutputExposurePolicy } from './output-policy-filter';
import { evaluateCapabilityPolicy } from './policy-evaluator';
import {
  reconcileMerchantAgentSpend,
  reserveMerchantAgentSpend,
} from './spend-gate';

export interface GatewayExecutionContext {
  claimedApproval?: ClaimedGatewayApproval;
  outputPolicy: DataExposurePolicy;
}

export interface GatewayExecutionRequest<TResult> {
  capabilityId: string;
  surface: CapabilitySurface;
  branchId?: string | null;
  stepUpVerifiedAtMs?: number | null;
  scopedOAuthVerified?: boolean;
  /** Server-sealed approval ID atomically claimed (`pending` -> `executing`) before execution. */
  approvalId?: string | null;
  approvedCapabilityVersion?: number;
  /** Optional expected SHA-256 args_hash bound to the claimed approval. */
  expectedArgsHash?: string;
  /** Required whenever `descriptor.idempotency === 'client_key'`. */
  idempotencyKey?: string;
  /** True only when the server verified a healthy merchant BYOK key. */
  byokVerified?: boolean;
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
      outboxError?: string;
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
        | 'CAPABILITY_VERSION_REQUIRED'
        | 'CAPABILITY_VERSION_MISMATCH'
        | 'IDEMPOTENCY_KEY_REQUIRED'
        | 'MISSING_REQUIRED_OUTBOX_EVENT'
        | 'UNDECLARED_OUTBOX_EVENT'
        | 'BUDGET_EXCEEDED'
        | 'EMERGENCY_KILL_SWITCH'
        | 'BYOK_KEY_REQUIRED'
        | 'IDEMPOTENT_REPLAY_ALREADY_EXECUTED'
        | 'IDEMPOTENT_REPLAY_IN_PROGRESS'
        | 'SPEND_CHECK_UNAVAILABLE';
      message: string;
      deepLinkPath?: string;
    };

/**
 * Universal Capability Execution Gateway.
 * Enforces per-surface permissions, step-up auth, mandatory client-key
 * idempotency, atomic args-bound approval claiming, Checkpoint 2 spend/BYOK
 * controls, metered cost reconciliation, post-commit outbox emission before
 * approval consumption, and declared outputPolicy filtering.
 */
export async function executeCapability<TResult>(
  ctx: MerchantAgentAuthContext,
  request: GatewayExecutionRequest<TResult>
): Promise<GatewayExecutionResult<TResult>> {
  const descriptor = getCapabilityDescriptor(request.capabilityId);
  if (!descriptor) {
    return {
      ok: false,
      code: 'UNKNOWN_CAPABILITY',
      message: `Unknown capability "${request.capabilityId}".`,
    };
  }

  const trimmedIdemKey = request.idempotencyKey?.trim() || undefined;
  if (descriptor.idempotency === 'client_key' && !trimmedIdemKey) {
    return {
      ok: false,
      code: 'IDEMPOTENCY_KEY_REQUIRED',
      message: `Capability "${descriptor.id}" requires a non-empty idempotencyKey.`,
    };
  }

  if (descriptor.emitsEvents.length > 0 && !request.outboxEvent) {
    return {
      ok: false,
      code: 'MISSING_REQUIRED_OUTBOX_EVENT',
      message: `Capability "${descriptor.id}" declares required outbox events and must supply outboxEvent metadata.`,
    };
  }

  if (
    request.outboxEvent &&
    !descriptor.emitsEvents.includes(request.outboxEvent.eventType)
  ) {
    return {
      ok: false,
      code: 'UNDECLARED_OUTBOX_EVENT',
      message: `Event "${request.outboxEvent.eventType}" is not declared in "${descriptor.id}.emitsEvents".`,
    };
  }

  const decision = evaluateCapabilityPolicy({
    capability: descriptor,
    surface: request.surface,
    access: ctx.access,
    stepUpVerifiedAtMs: request.stepUpVerifiedAtMs,
    scopedOAuthVerified: request.scopedOAuthVerified,
    approvalId: request.approvalId,
    approvedCapabilityVersion: request.approvedCapabilityVersion,
  });

  if (!decision.allowed) {
    return {
      ok: false,
      code: decision.code,
      message: decision.message,
      ...(decision.deepLinkPath ? { deepLinkPath: decision.deepLinkPath } : {}),
    };
  }

  const claimedApprovalId = request.approvalId?.trim() || null;
  let claimedApproval: ClaimedGatewayApproval | undefined;
  if (claimedApprovalId) {
    const claim = await claimGatewayApproval(
      ctx,
      claimedApprovalId,
      descriptor,
      request.expectedArgsHash
    );
    if (!claim.claimed) {
      return { ok: false, code: claim.code, message: claim.message };
    }
    claimedApproval = claim.approval;
  }

  const isMutatingOrProposal =
    descriptor.effect === 'propose' || descriptor.effect === 'execute';
  let reservationId = 'zero-cost';
  let reservedMicros = 0;
  if (descriptor.estimatedCostMicros > 0 || isMutatingOrProposal) {
    const spend = await reserveMerchantAgentSpend(ctx, {
      checkpoint: 'capability',
      capabilityId: descriptor.id,
      estimatedCostMicros: descriptor.estimatedCostMicros,
      idempotencyKey: trimmedIdemKey,
      alwaysEnforcePolicy: isMutatingOrProposal,
      byokVerified: request.byokVerified,
    });
    if (!spend.allowed) {
      if (claimedApprovalId) {
        await finalizeGatewayApproval(ctx, claimedApprovalId, 'failed');
      }
      return { ok: false, code: spend.code, message: spend.message };
    }
    reservationId = spend.reservationId;
    reservedMicros = spend.reservedMicros;
  }

  if (isMutatingOrProposal) {
    request.onSideEffectStarted?.();
  }

  let data: TResult;
  try {
    data = await request.execute(descriptor, {
      claimedApproval,
      outputPolicy: decision.policy.outputPolicy,
    });
  } catch (err) {
    if (claimedApprovalId) {
      await finalizeGatewayApproval(ctx, claimedApprovalId, 'failed');
    }
    if (reservationId !== 'zero-cost') {
      const released = await reconcileMerchantAgentSpend(ctx, {
        reservationId,
        actualCostMicros: 0,
        release: true,
      });
      if (!released) {
        logger.warn({
          message: 'Failed to release merchant agent spend reservation',
          merchantId: ctx.merchantId,
          capabilityId: descriptor.id,
          reservationId,
        });
      }
    }
    throw err;
  }

  let spendReconciled = true;
  if (reservationId !== 'zero-cost') {
    const rawActual = request.resolveActualCostMicros
      ? request.resolveActualCostMicros(data)
      : reservedMicros;
    const boundedActual = Math.min(
      reservedMicros,
      Math.max(0, Math.trunc(Number.isFinite(rawActual) ? rawActual : 0))
    );
    spendReconciled = await reconcileMerchantAgentSpend(ctx, {
      reservationId,
      actualCostMicros: boundedActual,
    });
    if (!spendReconciled) {
      logger.warn({
        message: 'Failed to reconcile merchant agent spend reservation',
        merchantId: ctx.merchantId,
        capabilityId: descriptor.id,
        reservationId,
      });
    }
  }

  let outboxEmitted = false;
  let outboxError: string | undefined;
  if (request.outboxEvent) {
    const outboxResult = await emitMerchantAgentOutboxEvent(ctx, {
      eventType: request.outboxEvent.eventType,
      eventVersion: 1,
      aggregateType: request.outboxEvent.aggregateType,
      aggregateId: request.outboxEvent.resolveAggregateId(data),
      capabilityId: descriptor.id,
      capabilityVersion: descriptor.version,
      surface: request.surface,
      branchId: request.branchId ?? null,
      payload: request.outboxEvent.resolvePayload(data),
    });
    outboxEmitted = outboxResult.emitted;
    if (!outboxResult.emitted) {
      outboxError = outboxResult.error;
      logger.error({
        message: 'Post-commit merchant agent domain outbox emission failed',
        merchantId: ctx.merchantId,
        capabilityId: descriptor.id,
        eventType: request.outboxEvent.eventType,
        error: outboxResult.error,
      });
    }
  }

  // Only consume claimed approvals after durable outbox emission succeeds
  // (when an outbox event is required), leaving failed outbox emissions in
  // `executing` for reconciliation instead of silently losing events.
  if (claimedApprovalId && (!request.outboxEvent || outboxEmitted)) {
    await finalizeGatewayApproval(ctx, claimedApprovalId, 'consumed');
  }

  return {
    ok: true,
    capabilityId: descriptor.id,
    capabilityVersion: descriptor.version,
    outputPolicy: decision.policy.outputPolicy,
    spendReconciled,
    outboxEmitted,
    ...(outboxError ? { outboxError } : {}),
    data: applyOutputExposurePolicy(data, decision.policy.outputPolicy),
  };
}
