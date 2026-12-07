import {
  type DomainOutboxEvent,
  domainOutboxEventSchema,
} from '@baci/shared/contracts';
import type { MerchantAgentAuthContext } from '../auth-context';

export interface OutboxEmitResult {
  emitted: boolean;
  eventId?: string;
  error?: string;
}

/**
 * Emits a validated, versioned domain event into the transactional
 * `private.merchant_agent_domain_outbox` via the authenticated SQL RPC.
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
