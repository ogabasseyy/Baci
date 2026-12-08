import {
  type CapabilitySurface,
  type DomainOutboxEvent,
  domainOutboxEventSchema,
} from '@baci/shared/contracts';
import type { MerchantAgentAuthContext } from '../auth-context';
import { signMerchantAgentServerProof } from '../server-proof';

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
      payload: params.resolvePayload(params.result),
    };
    const parsed = domainOutboxEventSchema.safeParse(candidate);
    if (!parsed.success) {
      return { ok: false, reason: 'schema_validation_failed' };
    }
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
