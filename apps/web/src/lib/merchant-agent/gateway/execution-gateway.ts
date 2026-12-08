import { z } from 'zod';
import { logger } from '@/lib/logger';
import type { MerchantAgentAuthContext } from '../auth-context';
import {
  type ClaimedGatewayApproval,
  claimGatewayApproval,
  ExecutionDeadlineError,
  finalizeApprovalWithWarning,
  MAX_CLAIMED_EXECUTION_DEADLINE_MS,
  resolveClaimArgsHash,
  runWithLeaseDeadline,
  verifyMerchantBranchOwnership,
} from './approval-claim';
import { getCapabilityDescriptor } from './capability-registry';
import type {
  GatewayExecutionRequest,
  GatewayExecutionResult,
} from './execution-gateway-types';
import { finalizePostCommitOutboxAndApproval } from './outbox-emitter';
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

  const verifiedBranchId = request.branchId ?? null;
  if (
    verifiedBranchId !== null &&
    !uuidSchema.safeParse(verifiedBranchId).success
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
    args: request.args,
  });

  if (!decision.allowed) {
    return {
      ok: false,
      code: decision.code,
      message: decision.message,
      ...(decision.deepLinkPath ? { deepLinkPath: decision.deepLinkPath } : {}),
    };
  }

  // Verify branch ownership AFTER policy evaluation to prevent branch-existence oracle for unauthorized callers.
  if (
    verifiedBranchId !== null &&
    !(await verifyMerchantBranchOwnership(ctx, verifiedBranchId))
  ) {
    return {
      ok: false,
      code: 'BRANCH_NOT_OWNED',
      message: `Branch "${verifiedBranchId}" does not belong to merchant "${ctx.merchantId}".`,
    };
  }

  const claimedApprovalId = request.approvalId?.trim() || null;
  let claimedApproval: ClaimedGatewayApproval | undefined;
  if (claimedApprovalId) {
    const resolvedHash = resolveClaimArgsHash(
      claimedApprovalId,
      request.args,
      request.expectedArgsHash
    );
    if (!resolvedHash.ok) {
      return {
        ok: false,
        code: 'APPROVAL_ARGS_MISMATCH',
        message: resolvedHash.message,
      };
    }
    const claim = await claimGatewayApproval(
      ctx,
      claimedApprovalId,
      descriptor,
      resolvedHash.hash
    );
    if (!claim.claimed) {
      return { ok: false, code: claim.code, message: claim.message };
    }
    claimedApproval = claim.approval;
    if (
      request.verifyExpectedState &&
      !(await request.verifyExpectedState(claimedApproval.expectedState))
    ) {
      await finalizeApprovalWithWarning(ctx, claimedApproval, 'stale');
      return {
        ok: false,
        code: 'APPROVAL_STATE_STALE',
        message: `Underlying state changed since approval "${claimedApprovalId}" was sealed.`,
      };
    }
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

  let sideEffectCallbackFailed = false;
  let data: TResult;
  try {
    if (isMutatingOrProposal) {
      try {
        request.onSideEffectStarted?.();
      } catch (cbErr) {
        sideEffectCallbackFailed = true;
        throw cbErr;
      }
    }
    const deadlineMs =
      request.executionDeadlineMs ?? MAX_CLAIMED_EXECUTION_DEADLINE_MS;
    const boundArgs = claimedApproval
      ? claimedApproval.args
      : (request.args ?? {});
    data = await runWithLeaseDeadline(deadlineMs, (signal) =>
      request.execute(descriptor, {
        args: boundArgs,
        branchId: verifiedBranchId,
        claimedApproval,
        outputPolicy: decision.policy.outputPolicy,
        signal,
        throwIfAborted: () => {
          if (signal.aborted) {
            throw new ExecutionDeadlineError(deadlineMs);
          }
        },
      })
    );
  } catch (err) {
    if (err instanceof ExecutionDeadlineError) {
      await finalizeApprovalWithWarning(
        ctx,
        claimedApproval,
        'delivery_uncertain'
      );
      if (reservationId !== 'zero-cost') {
        await reconcileMerchantAgentSpend(ctx, {
          reservationId,
          actualCostMicros: reservedMicros,
        });
      }
      return {
        ok: false,
        code: 'EXECUTION_DEADLINE_EXCEEDED',
        message:
          'Execution exceeded the lease deadline; locked reservation and marked delivery_uncertain to prevent duplicate retries.',
      };
    }
    await finalizeApprovalWithWarning(
      ctx,
      claimedApproval,
      sideEffectCallbackFailed ? 'pending' : 'failed'
    );
    if (reservationId !== 'zero-cost') {
      // For client_key capabilities, an exception during execute may occur after an
      // external side effect committed; keep the idempotency key locked (release=false).
      const shouldLockIdemKey =
        !sideEffectCallbackFailed && descriptor.idempotency === 'client_key';
      const settled = await reconcileMerchantAgentSpend(ctx, {
        reservationId,
        actualCostMicros: shouldLockIdemKey ? reservedMicros : 0,
        release: !shouldLockIdemKey,
      });
      if (!settled) {
        logger.warn({
          message: 'Failed to settle merchant agent spend reservation on error',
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
    let rawActual = reservedMicros;
    let costResolverFailed = false;
    if (request.resolveActualCostMicros) {
      try {
        rawActual = request.resolveActualCostMicros(data);
      } catch (err) {
        costResolverFailed = true;
        logger.error({
          message: 'Post-commit resolveActualCostMicros threw',
          merchantId: ctx.merchantId,
          capabilityId: descriptor.id,
          reason: err instanceof Error ? err.message : 'cost_resolver_threw',
        });
      }
    }
    const boundedActual = Math.min(
      reservedMicros,
      Math.max(0, Math.trunc(Number.isFinite(rawActual) ? rawActual : 0))
    );
    spendReconciled = await reconcileMerchantAgentSpend(ctx, {
      reservationId,
      actualCostMicros: costResolverFailed ? reservedMicros : boundedActual,
    });
    if (!spendReconciled) {
      logger.warn({
        message: 'Failed to reconcile merchant agent spend reservation',
        merchantId: ctx.merchantId,
        capabilityId: descriptor.id,
        reservationId,
      });
      if (isMutatingOrProposal || descriptor.idempotency === 'client_key') {
        await finalizeApprovalWithWarning(
          ctx,
          claimedApproval,
          'delivery_uncertain'
        );
        return {
          ok: false,
          code: 'POST_COMMIT_FINALIZATION_FAILED',
          message:
            'Execution completed but spend reconciliation failed. Verify state before retrying.',
        };
      }
    }
    if (costResolverFailed) {
      await finalizeApprovalWithWarning(
        ctx,
        claimedApproval,
        'delivery_uncertain'
      );
      return {
        ok: false,
        code: 'POST_COMMIT_FINALIZATION_FAILED',
        message:
          'Execution completed but cost reconciliation resolver threw. Verify state before retrying.',
      };
    }
  }

  const postCommit = await finalizePostCommitOutboxAndApproval({
    ctx,
    claimedApproval,
    capabilityId: descriptor.id,
    capabilityVersion: descriptor.version,
    surface: request.surface,
    outputPolicy: decision.policy.outputPolicy,
    branchId: request.branchId,
    outboxEvent: request.outboxEvent,
    result: data,
  });
  if (!postCommit.ok) {
    return {
      ok: false,
      code: 'POST_COMMIT_FINALIZATION_FAILED',
      message: postCommit.message,
    };
  }

  return {
    ok: true,
    capabilityId: descriptor.id,
    capabilityVersion: descriptor.version,
    outputPolicy: decision.policy.outputPolicy,
    spendReconciled,
    outboxEmitted: postCommit.outboxEmitted,
    data: applyOutputExposurePolicy(data, decision.policy.outputPolicy),
  };
}
