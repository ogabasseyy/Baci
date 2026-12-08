import type { DomainOutboxEvent } from '@baci/shared/contracts';
import { z } from 'zod';
import { logger } from '@/lib/logger';
import type { MerchantAgentAuthContext } from '../auth-context';
import {
  type ClaimedGatewayApproval,
  claimGatewayApproval,
  finalizeGatewayApproval,
} from './approval-claim';
import { getCapabilityDescriptor } from './capability-registry';
import type {
  GatewayExecutionRequest,
  GatewayExecutionResult,
} from './execution-gateway-types';
import {
  buildValidatedOutboxPayload,
  emitMerchantAgentOutboxEvent,
} from './outbox-emitter';
import { applyOutputExposurePolicy } from './output-policy-filter';
import { evaluateCapabilityPolicy } from './policy-evaluator';
import {
  reconcileMerchantAgentSpend,
  reserveMerchantAgentSpend,
} from './spend-gate';

export type {
  GatewayExecutionContext,
  GatewayExecutionRequest,
  GatewayExecutionResult,
} from './execution-gateway-types';

const uuidSchema = z.string().uuid();

async function finalizeApprovalWithWarning(
  ctx: MerchantAgentAuthContext,
  approval: ClaimedGatewayApproval | undefined,
  outcome: 'pending' | 'failed' | 'delivery_uncertain'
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

/** Universal Capability Execution Gateway (post-commit outbox + atomic approval finalization). */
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

  if (
    request.branchId != null &&
    !uuidSchema.safeParse(request.branchId).success
  ) {
    return {
      ok: false,
      code: 'INVALID_BRANCH_ID',
      message: 'branchId must be a valid UUID when provided.',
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
  // Enforce spend policy and emergency kill-switch on every gateway call (including reads/drafts).
  const spend = await reserveMerchantAgentSpend(ctx, {
    checkpoint: 'capability',
    capabilityId: descriptor.id,
    estimatedCostMicros: descriptor.estimatedCostMicros,
    idempotencyKey: trimmedIdemKey,
    alwaysEnforcePolicy: true,
    byokVerified: request.byokVerified,
  });
  if (!spend.allowed) {
    await finalizeApprovalWithWarning(ctx, claimedApproval, 'pending');
    return { ok: false, code: spend.code, message: spend.message };
  }
  const { reservationId, reservedMicros } = spend;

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
    await finalizeApprovalWithWarning(ctx, claimedApproval, 'failed');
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

  let outboxPayload: DomainOutboxEvent | undefined;
  if (request.outboxEvent) {
    const built = buildValidatedOutboxPayload({
      eventType: request.outboxEvent.eventType,
      aggregateType: request.outboxEvent.aggregateType,
      resolveAggregateId: request.outboxEvent.resolveAggregateId,
      resolvePayload: request.outboxEvent.resolvePayload,
      capabilityId: descriptor.id,
      capabilityVersion: descriptor.version,
      surface: request.surface,
      branchId: request.branchId,
      result: data,
    });
    if (!built.ok) {
      logger.error({
        message: 'Post-commit outbox payload construction/validation failed',
        merchantId: ctx.merchantId,
        capabilityId: descriptor.id,
        reason: built.reason,
      });
      await finalizeApprovalWithWarning(
        ctx,
        claimedApproval,
        'delivery_uncertain'
      );
      return {
        ok: false,
        code: 'POST_COMMIT_FINALIZATION_FAILED',
        message:
          'Execution completed but outbox payload construction failed. Verify state before retrying.',
      };
    }
    outboxPayload = built.payload;
  }

  let outboxEmitted = false;
  if (claimedApproval) {
    const finalized = await finalizeGatewayApproval(
      ctx,
      claimedApproval.approvalId,
      claimedApproval.leaseToken,
      'consumed',
      outboxPayload
    );
    if (!finalized) {
      logger.error({
        message: 'Atomic approval consumption + outbox emission failed',
        merchantId: ctx.merchantId,
        capabilityId: descriptor.id,
        approvalId: claimedApproval.approvalId,
      });
      return {
        ok: false,
        code: 'POST_COMMIT_FINALIZATION_FAILED',
        message:
          'Execution completed but atomic approval/outbox finalization failed. Verify state before retrying.',
      };
    }
    outboxEmitted = Boolean(outboxPayload);
  } else if (outboxPayload) {
    const outboxResult = await emitMerchantAgentOutboxEvent(ctx, outboxPayload);
    if (!outboxResult.emitted) {
      logger.error({
        message: 'Post-commit merchant agent domain outbox emission failed',
        merchantId: ctx.merchantId,
        capabilityId: descriptor.id,
        eventType: outboxPayload.eventType,
        error: outboxResult.error,
      });
      return {
        ok: false,
        code: 'POST_COMMIT_FINALIZATION_FAILED',
        message:
          'Execution completed but domain outbox event emission failed. Verify state before retrying.',
      };
    }
    outboxEmitted = true;
  }

  return {
    ok: true,
    capabilityId: descriptor.id,
    capabilityVersion: descriptor.version,
    outputPolicy: decision.policy.outputPolicy,
    spendReconciled,
    outboxEmitted,
    data: applyOutputExposurePolicy(data, decision.policy.outputPolicy),
  };
}
