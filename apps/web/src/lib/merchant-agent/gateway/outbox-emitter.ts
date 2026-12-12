import {
  type CapabilitySurface,
  type DataExposurePolicy,
  type DomainOutboxEvent,
  domainOutboxEventSchema,
} from '@baci/shared/contracts';
import { logger } from '@/lib/logger';
import type { MerchantAgentAuthContext } from '../auth-context';
import {
  canonicalizeMerchantAgentJson,
  signMerchantAgentServerProof,
} from '../server-proof';
import {
  type ClaimedGatewayApproval,
  finalizeApprovalWithWarning,
  finalizeGatewayApproval,
} from './approval-claim';
import { applyOutputExposurePolicy } from './output-policy-filter';

export interface OutboxEmitResult {
  emitted: boolean;
  eventId?: string;
  error?: string;
}

export type OutboxBuildResult =
  | { ok: true; payload: DomainOutboxEvent }
  | { ok: false; reason: string };

/**
 * Safely constructs and schema-validates a domain outbox event from a
 * capability execution result without letting resolver exceptions escape.
 */
export function buildValidatedOutboxPayload<TResult>(params: {
  eventType: string;
  aggregateType: string;
  resolveAggregateId: (result: TResult) => string;
  resolvePayload: (result: TResult) => Record<string, unknown>;
  capabilityId: string;
  capabilityVersion: number;
  surface: CapabilitySurface;
  outputPolicy: DataExposurePolicy;
  branchId?: string | null;
  result: TResult;
}): OutboxBuildResult {
  try {
    const candidate = {
      eventType: params.eventType,
      eventVersion: 1,
      aggregateType: params.aggregateType,
      aggregateId: params.resolveAggregateId(params.result),
      capabilityId: params.capabilityId,
      capabilityVersion: params.capabilityVersion,
      surface: params.surface,
      branchId: params.branchId ?? null,
      // Always redact PII before durable outbox persistence, even on 'full' admin surfaces.
      payload: applyOutputExposurePolicy(
        params.resolvePayload(params.result),
        params.outputPolicy === 'summary_only' ? 'summary_only' : 'redacted_pii'
      ),
    };
    const parsed = domainOutboxEventSchema.safeParse(candidate);
    if (!parsed.success) {
      return { ok: false, reason: 'schema_validation_failed' };
    }
    // Verify JSON-compatibility (rejecting BigInt/NaN/cycles) before proof signing.
    canonicalizeMerchantAgentJson(parsed.data.payload);
    return {
      ok: true,
      payload: {
        ...parsed.data,
        branchId: parsed.data.branchId ?? null,
      },
    };
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error ? err.message : 'resolver_threw',
    };
  }
}

/**
 * Emits a validated, versioned domain event into `private.merchant_agent_domain_outbox`
 * via the server-proof-verified authenticated SQL RPC (preventing direct client forgery).
 */
export async function emitMerchantAgentOutboxEvent(
  ctx: MerchantAgentAuthContext,
  event: DomainOutboxEvent
): Promise<OutboxEmitResult> {
  const parsed = domainOutboxEventSchema.safeParse(event);
  if (!parsed.success) {
    return {
      emitted: false,
      error: 'Invalid domain outbox event payload',
    };
  }

  const e = parsed.data;
  const serverProof = signMerchantAgentServerProof({
    action: 'gateway_emit_outbox',
    merchantId: ctx.merchantId,
    userId: ctx.userId,
    payload: {
      aggregate_id: e.aggregateId,
      aggregate_type: e.aggregateType,
      branch_id: e.branchId ?? null,
      capability_id: e.capabilityId,
      capability_version: e.capabilityVersion,
      event_type: e.eventType,
      event_version: e.eventVersion,
      merchant_id: ctx.merchantId,
      payload: e.payload,
      surface: e.surface,
    },
  });

  const { data, error } = await ctx.supabase.rpc(
    'emit_merchant_agent_outbox_event',
    {
      p_merchant_id: ctx.merchantId,
      p_branch_id: e.branchId ?? null,
      p_event_type: e.eventType,
      p_event_version: e.eventVersion,
      p_aggregate_type: e.aggregateType,
      p_aggregate_id: e.aggregateId,
      p_capability_id: e.capabilityId,
      p_capability_version: e.capabilityVersion,
      p_surface: e.surface,
      p_payload: e.payload,
      p_server_proof: serverProof,
    }
  );

  if (error) {
    return { emitted: false, error: error.message };
  }

  const row = (data ?? {}) as { event_id?: string };
  return {
    emitted: true,
    eventId: row.event_id,
  };
}

/**
 * Builds/validates the surface-filtered outbox event and performs atomic
 * approval consumption + outbox insertion (or standalone outbox emission).
 */
export async function finalizePostCommitOutboxAndApproval<TResult>(params: {
  ctx: MerchantAgentAuthContext;
  claimedApproval: ClaimedGatewayApproval | undefined;
  capabilityId: string;
  capabilityVersion: number;
  surface: CapabilitySurface;
  outputPolicy: DataExposurePolicy;
  branchId?: string | null;
  outboxEvent?: {
    eventType: string;
    aggregateType: string;
    resolveAggregateId: (result: TResult) => string;
    resolvePayload: (result: TResult) => Record<string, unknown>;
  };
  result: TResult;
}): Promise<
  { ok: true; outboxEmitted: boolean } | { ok: false; message: string }
> {
  const { ctx, claimedApproval, capabilityId } = params;
  let outboxPayload: DomainOutboxEvent | undefined;
  if (params.outboxEvent) {
    const built = buildValidatedOutboxPayload({
      eventType: params.outboxEvent.eventType,
      aggregateType: params.outboxEvent.aggregateType,
      resolveAggregateId: params.outboxEvent.resolveAggregateId,
      resolvePayload: params.outboxEvent.resolvePayload,
      capabilityId,
      capabilityVersion: params.capabilityVersion,
      surface: params.surface,
      outputPolicy: params.outputPolicy,
      branchId: params.branchId,
      result: params.result,
    });
    if (!built.ok) {
      logger.error({
        message: 'Post-commit outbox payload construction/validation failed',
        merchantId: ctx.merchantId,
        capabilityId,
        reason: built.reason,
      });
      await finalizeApprovalWithWarning(
        ctx,
        claimedApproval,
        'delivery_uncertain'
      );
      return {
        ok: false,
        message:
          'Execution completed but outbox payload construction failed. Verify state before retrying.',
      };
    }
    outboxPayload = built.payload;
  }

  if (claimedApproval) {
    let finalized = false;
    try {
      finalized = await finalizeGatewayApproval(
        ctx,
        claimedApproval.approvalId,
        claimedApproval.leaseToken,
        'consumed',
        outboxPayload
      );
    } catch (err) {
      logger.error({
        message: 'Atomic approval consumption threw before RPC',
        merchantId: ctx.merchantId,
        capabilityId,
        approvalId: claimedApproval.approvalId,
        reason: err instanceof Error ? err.message : 'finalize_threw',
      });
    }
    if (!finalized) {
      logger.error({
        message: 'Atomic approval consumption + outbox emission failed',
        merchantId: ctx.merchantId,
        capabilityId,
        approvalId: claimedApproval.approvalId,
      });
      // Best-effort transition to terminal delivery_uncertain so stale lease reclaim cannot duplicate a committed side effect.
      await finalizeApprovalWithWarning(
        ctx,
        claimedApproval,
        'delivery_uncertain'
      );
      return {
        ok: false,
        message:
          'Execution completed but atomic approval/outbox finalization failed. Verify state before retrying.',
      };
    }
    return { ok: true, outboxEmitted: Boolean(outboxPayload) };
  }

  if (outboxPayload) {
    const outboxResult = await emitMerchantAgentOutboxEvent(ctx, outboxPayload);
    if (!outboxResult.emitted) {
      logger.error({
        message: 'Post-commit merchant agent domain outbox emission failed',
        merchantId: ctx.merchantId,
        capabilityId,
        eventType: outboxPayload.eventType,
        error: outboxResult.error,
      });
      return {
        ok: false,
        message:
          'Execution completed but domain outbox event emission failed. Verify state before retrying.',
      };
    }
    return { ok: true, outboxEmitted: true };
  }

  return { ok: true, outboxEmitted: false };
}
