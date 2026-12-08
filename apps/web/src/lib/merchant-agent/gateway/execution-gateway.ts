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
import { reconcileMerchantAgentSpend } from './spend-gate';
import {
  reconcilePostCommitSpend,
  runPreExecutionClaimAndSpendGate,
} from './spend-reconcile';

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

  if (
    (descriptor.emitsEvents.length > 0 ||
      Boolean(request.approvalId?.trim())) &&
    !request.outboxEvent
  ) {
    return {
      ok: false,
      code: 'MISSING_REQUIRED_OUTBOX_EVENT',
      message: `Capability "${descriptor.id}" requires outboxEvent metadata for event-emitting or approval-bound execution.`,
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
    stepUpVerifiedAtMs: ctx.attestations?.stepUpVerifiedAtMs,
    humanInteractiveVerified: ctx.attestations?.humanInteractiveVerified,
    scopedOAuthVerified: ctx.attestations?.scopedOAuthVerified,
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
  }

  const isMutatingOrProposal =
    descriptor.effect === 'propose' || descriptor.effect === 'execute';
  const preExec = await runPreExecutionClaimAndSpendGate({
    ctx,
    descriptor,
    surface: request.surface,
    claimedApproval,
    requestArgs: request.args,
    verifiedBranchId,
    approvalId: request.approvalId,
    approvedCapabilityVersion: request.approvedCapabilityVersion,
    verifyExpectedState: request.verifyExpectedState,
    trimmedIdemKey,
  });
  if (!preExec.ok) {
    return preExec.failure;
  }
  const { reservationId, reservedMicros, effectiveBranchId } = preExec;

  let sideEffectCallbackFailed = false;
  let sideEffectCommitted = false;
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
        branchId: effectiveBranchId,
        claimedApproval,
        outputPolicy: decision.policy.outputPolicy,
        signal,
        throwIfAborted: () => {
          if (signal.aborted) {
            throw new ExecutionDeadlineError(deadlineMs);
          }
        },
        markSideEffectCommitted: () => {
          sideEffectCommitted = true;
        },
        providerIdempotencyKey:
          claimedApproval?.approvalId ?? trimmedIdemKey ?? null,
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
    const errorOutcome = sideEffectCommitted
      ? 'delivery_uncertain'
      : sideEffectCallbackFailed
        ? 'pending'
        : 'failed';
    await finalizeApprovalWithWarning(ctx, claimedApproval, errorOutcome);
    if (reservationId !== 'zero-cost') {
      const shouldLockReservation =
        sideEffectCommitted ||
        (!sideEffectCallbackFailed && descriptor.idempotency === 'client_key');
      const settled = await reconcileMerchantAgentSpend(ctx, {
        reservationId,
        actualCostMicros: shouldLockReservation ? reservedMicros : 0,
        release: !shouldLockReservation,
      });
      if (!settled) {
        logger.warn({
          message: 'Failed to settle spend reservation on error',
          merchantId: ctx.merchantId,
          capabilityId: descriptor.id,
          reservationId,
        });
      }
    }
    throw err;
  }

  const spendPost = await reconcilePostCommitSpend({
    ctx,
    descriptor,
    reservationId,
    reservedMicros,
    isMutatingOrProposal,
    claimedApproval,
    resolveActualCostMicros: request.resolveActualCostMicros,
    data,
  });
  if (!spendPost.ok) {
    return {
      ok: false,
      code: 'POST_COMMIT_FINALIZATION_FAILED',
      message: spendPost.message,
    };
  }
  const { spendReconciled } = spendPost;

  const postCommit = await finalizePostCommitOutboxAndApproval({
    ctx,
    claimedApproval,
    capabilityId: descriptor.id,
    capabilityVersion: descriptor.version,
    surface: request.surface,
    outputPolicy: decision.policy.outputPolicy,
    branchId: effectiveBranchId,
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
