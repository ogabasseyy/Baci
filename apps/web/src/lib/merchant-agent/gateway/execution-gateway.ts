import type {
  CapabilityDescriptor,
  CapabilitySurface,
  DataExposurePolicy,
} from '@baci/shared/contracts';
import { logger } from '@/lib/logger';
import type { MerchantAgentAuthContext } from '../auth-context';
import { getCapabilityDescriptor } from './capability-registry';
import { emitMerchantAgentOutboxEvent } from './outbox-emitter';
import { evaluateCapabilityPolicy } from './policy-evaluator';
import {
  reconcileMerchantAgentSpend,
  reserveMerchantAgentSpend,
} from './spend-gate';

export interface GatewayExecutionRequest<TResult> {
  capabilityId: string;
  surface: CapabilitySurface;
  branchId?: string | null;
  stepUpVerifiedAtMs?: number | null;
  scopedOAuthVerified?: boolean;
  /** Server-sealed approval ID verified against private.merchant_agent_approvals before execution. */
  approvalId?: string | null;
  approvedCapabilityVersion?: number;
  idempotencyKey?: string;
  onSideEffectStarted?: () => void;
  /** Optional actual metered cost resolver (clamped to [0, descriptor.estimatedCostMicros]). */
  resolveActualCostMicros?: (result: TResult) => number;
  /**
   * Optional post-commit outbox event metadata (must match descriptor.emitsEvents).
   * Note: for strict single-transaction atomicity, SQL RPCs should insert directly
   * into private.merchant_agent_domain_outbox within their own DB transaction.
   */
  outboxEvent?: {
    eventType: string;
    aggregateType: string;
    resolveAggregateId: (result: TResult) => string;
    resolvePayload: (result: TResult) => Record<string, unknown>;
  };
  execute: (descriptor: CapabilityDescriptor) => Promise<TResult>;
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
        | 'CAPABILITY_VERSION_REQUIRED'
        | 'CAPABILITY_VERSION_MISMATCH'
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

async function verifyApprovalServerSide(
  ctx: MerchantAgentAuthContext,
  approvalId: string,
  capability: CapabilityDescriptor
): Promise<
  | { valid: true }
  | {
      valid: false;
      code: 'APPROVAL_VERIFICATION_FAILED' | 'CAPABILITY_VERSION_MISMATCH';
      message: string;
    }
> {
  const { data, error } = await ctx.supabase.rpc(
    'verify_merchant_agent_approval_for_gateway',
    {
      p_merchant_id: ctx.merchantId,
      p_approval_id: approvalId,
      p_capability_id: capability.id,
      p_expected_version: capability.version,
    }
  );
  if (error) {
    return {
      valid: false,
      code: 'APPROVAL_VERIFICATION_FAILED',
      message: 'Could not verify approval record server-side.',
    };
  }
  const row = (data ?? {}) as { valid?: boolean; reason?: string };
  if (row.valid === true) return { valid: true };
  if (row.reason === 'version_mismatch') {
    return {
      valid: false,
      code: 'CAPABILITY_VERSION_MISMATCH',
      message: `Stored approval version does not match capability "${capability.id}" v${capability.version}.`,
    };
  }
  return {
    valid: false,
    code: 'APPROVAL_VERIFICATION_FAILED',
    message: `Approval "${approvalId}" failed server-side verification (${row.reason ?? 'invalid'}).`,
  };
}

/**
 * Universal Capability Execution Gateway.
 * Enforces per-surface permissions, step-up auth, DB-backed approval & capability
 * version verification, Checkpoint 2 spend/idempotency gates, metered cost
 * reconciliation, and declared post-commit outbox emission.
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

  if (typeof request.approvalId === 'string' && request.approvalId.trim()) {
    const verified = await verifyApprovalServerSide(
      ctx,
      request.approvalId.trim(),
      descriptor
    );
    if (!verified.valid) {
      return {
        ok: false,
        code: verified.code,
        message: verified.message,
      };
    }
  }

  const isMutatingOrProposal =
    descriptor.effect === 'propose' || descriptor.effect === 'execute';
  let reservationId = 'zero-cost';
  if (descriptor.estimatedCostMicros > 0 || isMutatingOrProposal) {
    const spend = await reserveMerchantAgentSpend(ctx, {
      checkpoint: 'capability',
      capabilityId: descriptor.id,
      estimatedCostMicros: descriptor.estimatedCostMicros,
      idempotencyKey: request.idempotencyKey,
      alwaysEnforcePolicy: isMutatingOrProposal,
    });
    if (!spend.allowed) {
      return {
        ok: false,
        code: spend.code,
        message: spend.message,
      };
    }
    reservationId = spend.reservationId;
  }

  if (isMutatingOrProposal) {
    request.onSideEffectStarted?.();
  }

  let data: TResult;
  try {
    data = await request.execute(descriptor);
  } catch (err) {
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
      : descriptor.estimatedCostMicros;
    const boundedActual = Math.min(
      descriptor.estimatedCostMicros,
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

  let outboxEmitted = true;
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
    if (!outboxResult.emitted) {
      outboxEmitted = false;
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

  return {
    ok: true,
    capabilityId: descriptor.id,
    capabilityVersion: descriptor.version,
    outputPolicy: decision.policy.outputPolicy,
    spendReconciled,
    outboxEmitted,
    ...(outboxError ? { outboxError } : {}),
    data,
  };
}
