import type {
  CapabilityDescriptor,
  CapabilitySurface,
  DataExposurePolicy,
} from '@baci/shared/contracts';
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
  approvedCapabilityVersion?: number;
  idempotencyKey?: string;
  onSideEffectStarted?: () => void;
  /** Optional outbox event metadata emitted after successful execution. */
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
        | 'CAPABILITY_VERSION_MISMATCH'
        | 'BUDGET_EXCEEDED'
        | 'EMERGENCY_KILL_SWITCH'
        | 'BYOK_KEY_REQUIRED'
        | 'SPEND_CHECK_UNAVAILABLE';
      message: string;
      deepLinkPath?: string;
    };

/**
 * Universal Capability Execution Gateway.
 * Enforces identical per-surface permissions, step-up auth, capability version
 * binding, Checkpoint 2 spend limits, side-effect signaling, and outbox events
 * across all Baci surfaces (admin_interactive, admin_assistant, external_mcp,
 * voice_assistant, automation).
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

  const decision = evaluateCapabilityPolicy({
    capability: descriptor,
    surface: request.surface,
    access: ctx.access,
    stepUpVerifiedAtMs: request.stepUpVerifiedAtMs,
    scopedOAuthVerified: request.scopedOAuthVerified,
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

  let reservationId = 'zero-cost';
  if (descriptor.estimatedCostMicros > 0) {
    const spend = await reserveMerchantAgentSpend(ctx, {
      checkpoint: 'capability',
      capabilityId: descriptor.id,
      estimatedCostMicros: descriptor.estimatedCostMicros,
      idempotencyKey: request.idempotencyKey,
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

  if (descriptor.effect === 'propose' || descriptor.effect === 'execute') {
    request.onSideEffectStarted?.();
  }

  let data: TResult;
  try {
    data = await request.execute(descriptor);
  } catch (err) {
    if (reservationId !== 'zero-cost') {
      await reconcileMerchantAgentSpend(ctx, {
        reservationId,
        actualCostMicros: 0,
        release: true,
      });
    }
    throw err;
  }

  if (reservationId !== 'zero-cost') {
    await reconcileMerchantAgentSpend(ctx, {
      reservationId,
      actualCostMicros: descriptor.estimatedCostMicros,
    });
  }

  if (request.outboxEvent) {
    await emitMerchantAgentOutboxEvent(ctx, {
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
  }

  return {
    ok: true,
    capabilityId: descriptor.id,
    capabilityVersion: descriptor.version,
    outputPolicy: decision.policy.outputPolicy,
    data,
  };
}
