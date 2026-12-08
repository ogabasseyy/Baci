import { z } from 'zod';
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
import { settleExecutionError } from './error-settlement';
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

  // Bound execution by the approval's absolute expiration and lease lifetime (5s finalization buffer).
  let effectiveDeadlineMs =
    request.executionDeadlineMs ?? MAX_CLAIMED_EXECUTION_DEADLINE_MS;
  if (claimedApproval) {
    const now = Date.now();
    const limits = [
      claimedApproval.expiresAtMs,
      claimedApproval.leaseExpiresAtMs,
    ].filter((t): t is number => typeof t === 'number' && Number.isFinite(t));
    if (limits.length > 0) {
      const remainingMs = Math.min(...limits) - now - 5_000;
      if (remainingMs <= 0) {
        await finalizeApprovalWithWarning(ctx, claimedApproval, 'pending');
        if (reservationId !== 'zero-cost') {
          await reconcileMerchantAgentSpend(ctx, {
            reservationId,
            actualCostMicros: 0,
            release: true,
          });
        }
        return {
          ok: false,
          code: 'EXECUTION_DEADLINE_EXCEEDED',
          message:
            'Approval or lease expired before handler execution could start.',
        };
      }
      effectiveDeadlineMs = Math.min(effectiveDeadlineMs, remainingMs);
    }
  }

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
    const boundArgs = claimedApproval
      ? claimedApproval.args
      : (request.args ?? {});
    data = await runWithLeaseDeadline(effectiveDeadlineMs, (signal) =>
      request.execute(descriptor, {
        args: boundArgs,
        branchId: effectiveBranchId,
        claimedApproval,
        outputPolicy: decision.policy.outputPolicy,
        signal,
        throwIfAborted: () => {
          if (signal.aborted) {
            throw new ExecutionDeadlineError(effectiveDeadlineMs);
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
    const deadlineFailure = await settleExecutionError({
      ctx,
      descriptor,
      claimedApproval,
      reservationId,
      reservedMicros,
      isDeadlineError: err instanceof ExecutionDeadlineError,
      sideEffectCommitted,
      sideEffectCallbackFailed,
    });
    if (deadlineFailure) return deadlineFailure;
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
