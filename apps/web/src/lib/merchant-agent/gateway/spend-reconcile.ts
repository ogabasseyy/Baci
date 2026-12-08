import type {
  CapabilityDescriptor,
  CapabilitySurface,
} from '@baci/shared/contracts';
import { logger } from '@/lib/logger';
import type { MerchantAgentAuthContext } from '../auth-context';
import {
  type ClaimedGatewayApproval,
  finalizeApprovalWithWarning,
} from './approval-claim';
import type { GatewayExecutionResult } from './execution-gateway-types';
import { evaluateCapabilityPolicy } from './policy-evaluator';
import {
  reconcileMerchantAgentSpend,
  reserveMerchantAgentSpend,
} from './spend-gate';

export type PreExecutionGateResult =
  | { ok: true; reservationId: string; reservedMicros: number }
  | {
      ok: false;
      failure: Extract<GatewayExecutionResult<never>, { ok: false }>;
    };

/**
 * Runs post-claim pre-execution checks (sealed-args RBAC re-evaluation,
 * expectedState drift check, and Checkpoint 2 spend/kill-switch reservation),
 * releasing any claimed approval back to `pending` if a step throws.
 */
export async function runPreExecutionClaimAndSpendGate(params: {
  ctx: MerchantAgentAuthContext;
  descriptor: CapabilityDescriptor;
  surface: CapabilitySurface;
  claimedApproval: ClaimedGatewayApproval | undefined;
  stepUpVerifiedAtMs?: number | null;
  scopedOAuthVerified?: boolean;
  approvalId?: string | null;
  approvedCapabilityVersion?: number;
  verifyExpectedState?: (
    expectedState: Record<string, unknown>
  ) => Promise<boolean> | boolean;
  trimmedIdemKey?: string;
  byokVerified?: boolean;
}): Promise<PreExecutionGateResult> {
  const { ctx, descriptor, claimedApproval } = params;
  try {
    if (claimedApproval) {
      const sealedPolicy = evaluateCapabilityPolicy({
        capability: descriptor,
        surface: params.surface,
        access: ctx.access,
        stepUpVerifiedAtMs: params.stepUpVerifiedAtMs,
        scopedOAuthVerified: params.scopedOAuthVerified,
        approvalId: params.approvalId,
        approvedCapabilityVersion: params.approvedCapabilityVersion,
        args: claimedApproval.args,
      });
      if (!sealedPolicy.allowed) {
        await finalizeApprovalWithWarning(ctx, claimedApproval, 'pending');
        return {
          ok: false,
          failure: {
            ok: false,
            code: sealedPolicy.code,
            message: sealedPolicy.message,
          },
        };
      }
      if (
        params.verifyExpectedState &&
        !(await params.verifyExpectedState(claimedApproval.expectedState))
      ) {
        await finalizeApprovalWithWarning(ctx, claimedApproval, 'stale');
        return {
          ok: false,
          failure: {
            ok: false,
            code: 'APPROVAL_STATE_STALE',
            message: `Underlying state changed since approval "${claimedApproval.approvalId}" was sealed.`,
          },
        };
      }
    }

    const spend = await reserveMerchantAgentSpend(ctx, {
      checkpoint: 'capability',
      capabilityId: descriptor.id,
      estimatedCostMicros: descriptor.estimatedCostMicros,
      idempotencyKey: params.trimmedIdemKey,
      alwaysEnforcePolicy: true,
      byokVerified: params.byokVerified,
    });
    if (!spend.allowed) {
      await finalizeApprovalWithWarning(ctx, claimedApproval, 'pending');
      return {
        ok: false,
        failure: { ok: false, code: spend.code, message: spend.message },
      };
    }
    return {
      ok: true,
      reservationId: spend.reservationId,
      reservedMicros: spend.reservedMicros,
    };
  } catch (preExecErr) {
    try {
      await finalizeApprovalWithWarning(ctx, claimedApproval, 'pending');
    } catch {
      // Best-effort release so secondary proof errors never mask preExecErr.
    }
    throw preExecErr;
  }
}

export type PostCommitSpendResult =
  | { ok: true; spendReconciled: boolean }
  | { ok: false; message: string };

/**
 * Reconciles metered spend after a capability handler returns. Guards
 * `resolveActualCostMicros` against throws (settling fail-closed at
 * `reservedMicros` and marking any claimed approval `delivery_uncertain`) and
 * surfaces reconciliation failures on mutating/proposal/client_key executions.
 */
export async function reconcilePostCommitSpend<TResult>(params: {
  ctx: MerchantAgentAuthContext;
  descriptor: CapabilityDescriptor;
  reservationId: string;
  reservedMicros: number;
  isMutatingOrProposal: boolean;
  claimedApproval: ClaimedGatewayApproval | undefined;
  resolveActualCostMicros?: (result: TResult) => number;
  data: TResult;
}): Promise<PostCommitSpendResult> {
  const { ctx, descriptor, reservationId, reservedMicros, claimedApproval } =
    params;
  if (reservationId === 'zero-cost') {
    return { ok: true, spendReconciled: true };
  }

  let rawActual = reservedMicros;
  let costResolverFailed = false;
  if (params.resolveActualCostMicros) {
    try {
      rawActual = params.resolveActualCostMicros(params.data);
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
  const spendReconciled = await reconcileMerchantAgentSpend(ctx, {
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
    if (
      params.isMutatingOrProposal ||
      descriptor.idempotency === 'client_key'
    ) {
      await finalizeApprovalWithWarning(
        ctx,
        claimedApproval,
        'delivery_uncertain'
      );
      return {
        ok: false,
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
      message:
        'Execution completed but cost reconciliation resolver threw. Verify state before retrying.',
    };
  }

  return { ok: true, spendReconciled };
}
