import type { CapabilityDescriptor } from '@baci/shared/contracts';
import { logger } from '@/lib/logger';
import type { MerchantAgentAuthContext } from '../auth-context';
import {
  type ClaimedGatewayApproval,
  finalizeApprovalWithWarning,
} from './approval-claim';
import type { GatewayExecutionResult } from './execution-gateway-types';
import { reconcileMerchantAgentSpend } from './spend-gate';

/**
 * Settles approval and spend reservation when execution times out or throws.
 * Checks reconciliation success on timeout so the gateway never falsely claims
 * an idempotency lock when settlement failed.
 */
export async function settleExecutionError(params: {
  ctx: MerchantAgentAuthContext;
  descriptor: CapabilityDescriptor;
  claimedApproval: ClaimedGatewayApproval | undefined;
  reservationId: string;
  reservedMicros: number;
  isDeadlineError: boolean;
  sideEffectCommitted: boolean;
  sideEffectCallbackFailed: boolean;
}): Promise<Extract<GatewayExecutionResult<never>, { ok: false }> | null> {
  const { ctx, descriptor, claimedApproval, reservationId, reservedMicros } =
    params;
  if (params.isDeadlineError) {
    await finalizeApprovalWithWarning(
      ctx,
      claimedApproval,
      'delivery_uncertain'
    );
    let locked = true;
    if (reservationId !== 'zero-cost') {
      locked = await reconcileMerchantAgentSpend(ctx, {
        reservationId,
        actualCostMicros: reservedMicros,
      });
      if (!locked) {
        logger.error({
          message: 'Failed to lock spend reservation after execution deadline',
          merchantId: ctx.merchantId,
          capabilityId: descriptor.id,
          reservationId,
        });
      }
    }
    return {
      ok: false,
      code: 'EXECUTION_DEADLINE_EXCEEDED',
      message: locked
        ? 'Execution exceeded the lease deadline; locked reservation and marked delivery_uncertain to prevent duplicate retries.'
        : 'Execution exceeded the lease deadline and spend reservation lock settlement failed; verify state before retrying.',
    };
  }

  const errorOutcome = params.sideEffectCommitted
    ? 'delivery_uncertain'
    : params.sideEffectCallbackFailed
      ? 'pending'
      : 'failed';
  await finalizeApprovalWithWarning(ctx, claimedApproval, errorOutcome);
  if (reservationId !== 'zero-cost') {
    const shouldLock =
      params.sideEffectCommitted ||
      (!params.sideEffectCallbackFailed &&
        descriptor.idempotency === 'client_key');
    const settled = await reconcileMerchantAgentSpend(ctx, {
      reservationId,
      actualCostMicros: shouldLock ? reservedMicros : 0,
      release: !shouldLock,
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
  return null;
}
