import { domainOutboxEventSchema } from '@baci/shared/contracts';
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
  GatewayExecutionContext,
  GatewayExecutionRequest,
  GatewayExecutionResult,
} from './execution-gateway-types';
import { emitMerchantAgentOutboxEvent } from './outbox-emitter';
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
};

const uuidSchema = z.string().uuid();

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
      if (
        claimedApprovalId &&
        !(await finalizeGatewayApproval(ctx, claimedApprovalId, 'pending'))
      ) {
        logger.warn({
          message:
            'Failed to release claimed approval to pending; 5-minute lease will auto-recover',
          merchantId: ctx.merchantId,
          approvalId: claimedApprovalId,
        });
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
    if (
      claimedApprovalId &&
      !(await finalizeGatewayApproval(ctx, claimedApprovalId, 'failed'))
    ) {
      logger.warn({
        message:
          'Failed to mark claimed approval as failed; 5-minute lease will auto-recover',
        merchantId: ctx.merchantId,
        approvalId: claimedApprovalId,
      });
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

  const rawOutboxPayload = request.outboxEvent
    ? {
        eventType: request.outboxEvent.eventType,
        eventVersion: 1,
        aggregateType: request.outboxEvent.aggregateType,
        aggregateId: request.outboxEvent.resolveAggregateId(data),
        capabilityId: descriptor.id,
        capabilityVersion: descriptor.version,
        surface: request.surface,
        branchId: request.branchId ?? null,
        payload: request.outboxEvent.resolvePayload(data),
      }
    : undefined;

  let outboxPayload = rawOutboxPayload;
  if (rawOutboxPayload) {
    const validatedOutbox = domainOutboxEventSchema.safeParse(rawOutboxPayload);
    if (!validatedOutbox.success) {
      if (claimedApprovalId) {
        await finalizeGatewayApproval(ctx, claimedApprovalId, 'failed');
      }
      return {
        ok: false,
        code: 'INVALID_OUTBOX_PAYLOAD',
        message: 'Constructed domain outbox payload failed schema validation.',
      };
    }
    outboxPayload = {
      ...validatedOutbox.data,
      branchId: validatedOutbox.data.branchId ?? null,
    };
  }

  let outboxEmitted = false;
  if (claimedApprovalId) {
    // Atomic RPC: inserts outbox row (if declared) and marks approval `consumed` together.
    const finalized = await finalizeGatewayApproval(
      ctx,
      claimedApprovalId,
      'consumed',
      outboxPayload
    );
    if (!finalized) {
      logger.error({
        message: 'Atomic approval consumption + outbox emission failed',
        merchantId: ctx.merchantId,
        capabilityId: descriptor.id,
        approvalId: claimedApprovalId,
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
