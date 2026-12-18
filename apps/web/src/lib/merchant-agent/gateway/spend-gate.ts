import type { BillingPolicy } from '@baci/shared/contracts';
import type { MerchantAgentAuthContext } from '../auth-context';
import { signMerchantAgentServerProof } from '../server-proof';

export const DEFAULT_INFERENCE_RESERVATION_MICROS = 5_000; // $0.005 pre-call reservation

export interface SpendReservationInput {
  checkpoint: 'inference' | 'capability';
  capabilityId?: string;
  estimatedCostMicros: number;
  idempotencyKey?: string;
  /** When true, always invoke the spend RPC even at 0 micros to enforce emergency_disabled and policy checks. */
  alwaysEnforcePolicy?: boolean;
  /** True only when the server has verified an active, healthy merchant BYOK credential. */
  byokVerified?: boolean;
}

export type SpendReservationResult =
  | {
      allowed: true;
      reservationId: string;
      billingPolicy: BillingPolicy;
      reservedMicros: number;
      remainingBudgetMicros: number;
    }
  | {
      allowed: false;
      code:
        | 'BUDGET_EXCEEDED'
        | 'EMERGENCY_KILL_SWITCH'
        | 'BYOK_KEY_REQUIRED'
        | 'IDEMPOTENT_REPLAY_ALREADY_EXECUTED'
        | 'IDEMPOTENT_REPLAY_IN_PROGRESS'
        | 'SPEND_CHECK_UNAVAILABLE';
      billingPolicy?: BillingPolicy;
      reservationId?: string;
      message: string;
    };

export interface BillingEligibilityInput {
  billingPolicy: BillingPolicy;
  hasMerchantByokKey: boolean;
  merchantByokHealthy: boolean;
  hybridFallbackAllowanceMicros?: number;
}

export type BillingEligibilityDecision =
  | {
      allowed: true;
      useMerchantByok: boolean;
      allowPlatformFallback: boolean;
    }
  | {
      allowed: false;
      code: 'BYOK_FAIL_CLOSED';
      message: string;
    };

/**
 * Pure Checkpoint 1 billing policy decision executed BEFORE the first model invocation.
 * Guarantees `merchant_funded` NEVER falls back to Baci platform credentials ($0 leak).
 */
export function resolveBillingProviderEligibility(
  input: BillingEligibilityInput
): BillingEligibilityDecision {
  if (input.billingPolicy === 'merchant_funded') {
    if (!input.hasMerchantByokKey || !input.merchantByokHealthy) {
      return {
        allowed: false,
        code: 'BYOK_FAIL_CLOSED',
        message:
          'Merchant-funded AI policy requires a valid, active BYOK provider key. Platform fallback is disabled.',
      };
    }
    return {
      allowed: true,
      useMerchantByok: true,
      allowPlatformFallback: false,
    };
  }

  if (input.billingPolicy === 'hybrid') {
    if (input.hasMerchantByokKey && input.merchantByokHealthy) {
      return {
        allowed: true,
        useMerchantByok: true,
        allowPlatformFallback: (input.hybridFallbackAllowanceMicros ?? 0) > 0,
      };
    }
    if ((input.hybridFallbackAllowanceMicros ?? 0) > 0) {
      return {
        allowed: true,
        useMerchantByok: false,
        allowPlatformFallback: true,
      };
    }
    return {
      allowed: false,
      code: 'BYOK_FAIL_CLOSED',
      message:
        'Hybrid AI policy has no active BYOK key and zero remaining platform fallback allowance.',
    };
  }

  return {
    allowed: true,
    useMerchantByok: false,
    allowPlatformFallback: true,
  };
}

/**
 * Atomically reserves spend before inference (Checkpoint 1) or billable capability
 * execution (Checkpoint 2) via authenticated SQL RPC (no service-role client).
 */
export async function reserveMerchantAgentSpend(
  ctx: MerchantAgentAuthContext,
  input: SpendReservationInput
): Promise<SpendReservationResult> {
  if (
    input.estimatedCostMicros <= 0 &&
    input.checkpoint === 'capability' &&
    input.alwaysEnforcePolicy === false
  ) {
    return {
      allowed: true,
      reservationId: 'zero-cost',
      billingPolicy: 'baci_funded',
      reservedMicros: 0,
      remainingBudgetMicros: Number.MAX_SAFE_INTEGER,
    };
  }

  const estimatedMicros = Math.max(0, Math.trunc(input.estimatedCostMicros));
  const byokVerified = input.byokVerified === true;
  const serverProof = signMerchantAgentServerProof({
    action: 'gateway_reserve_spend',
    merchantId: ctx.merchantId,
    userId: ctx.userId,
    payload: {
      byok_verified: byokVerified,
      capability_id: input.capabilityId ?? null,
      checkpoint: input.checkpoint,
      estimated_micros: estimatedMicros,
      idempotency_key: input.idempotencyKey ?? null,
      merchant_id: ctx.merchantId,
    },
  });

  const { data, error } = await ctx.supabase.rpc(
    'reserve_merchant_agent_spend',
    {
      p_merchant_id: ctx.merchantId,
      p_checkpoint: input.checkpoint,
      p_capability_id: input.capabilityId ?? null,
      p_estimated_micros: estimatedMicros,
      p_idempotency_key: input.idempotencyKey ?? null,
      p_byok_verified: byokVerified,
      p_server_proof: serverProof,
    }
  );

  if (error) {
    return {
      allowed: false,
      code: 'SPEND_CHECK_UNAVAILABLE',
      message: 'Unable to verify AI spend budget right now. Please try again.',
    };
  }

  const row = (data ?? {}) as {
    allowed?: boolean;
    reservation_id?: string;
    billing_policy?: BillingPolicy;
    reserved_micros?: number;
    remaining_micros?: number;
    reason?: string;
  };

  if (row.allowed === true && row.reservation_id) {
    return {
      allowed: true,
      reservationId: row.reservation_id,
      billingPolicy: row.billing_policy ?? 'baci_funded',
      reservedMicros: Number(row.reserved_micros ?? estimatedMicros),
      remainingBudgetMicros: Number(row.remaining_micros ?? 0),
    };
  }

  const code =
    row.reason === 'emergency_disabled'
      ? 'EMERGENCY_KILL_SWITCH'
      : row.reason === 'byok_required'
        ? 'BYOK_KEY_REQUIRED'
        : row.reason === 'already_executed'
          ? 'IDEMPOTENT_REPLAY_ALREADY_EXECUTED'
          : row.reason === 'in_progress'
            ? 'IDEMPOTENT_REPLAY_IN_PROGRESS'
            : 'BUDGET_EXCEEDED';

  return {
    allowed: false,
    code,
    billingPolicy: row.billing_policy,
    ...(row.reservation_id ? { reservationId: row.reservation_id } : {}),
    message:
      code === 'EMERGENCY_KILL_SWITCH'
        ? 'Merchant AI assistant is temporarily paused by platform controls.'
        : code === 'BYOK_KEY_REQUIRED'
          ? 'Merchant-funded policy requires a valid BYOK provider key.'
          : code === 'IDEMPOTENT_REPLAY_ALREADY_EXECUTED'
            ? 'This idempotency key was already executed and cannot be re-run.'
            : code === 'IDEMPOTENT_REPLAY_IN_PROGRESS'
              ? 'An execution with this idempotency key is already in progress.'
              : 'Monthly AI budget limit reached for this store.',
  };
}

/**
 * Reconciles an earlier reservation to actual metered cost (or releases it when
 * `actualCostMicros` is 0 / execution failed before incurring cost).
 */
export async function reconcileMerchantAgentSpend(
  ctx: MerchantAgentAuthContext,
  input: {
    reservationId: string;
    actualCostMicros: number;
    release?: boolean;
  }
): Promise<boolean> {
  if (!input.reservationId || input.reservationId === 'zero-cost') {
    return true;
  }

  const actualMicros = Math.max(0, Math.trunc(input.actualCostMicros));
  const release = input.release === true;
  const serverProof = signMerchantAgentServerProof({
    action: 'gateway_reconcile_spend',
    merchantId: ctx.merchantId,
    userId: ctx.userId,
    payload: {
      actual_micros: actualMicros,
      merchant_id: ctx.merchantId,
      release,
      reservation_id: input.reservationId,
    },
  });

  const { data, error } = await ctx.supabase.rpc(
    'reconcile_merchant_agent_spend',
    {
      p_merchant_id: ctx.merchantId,
      p_reservation_id: input.reservationId,
      p_actual_micros: actualMicros,
      p_release: release,
      p_server_proof: serverProof,
    }
  );

  if (error) return false;
  return (data as { reconciled?: boolean } | null)?.reconciled === true;
}
