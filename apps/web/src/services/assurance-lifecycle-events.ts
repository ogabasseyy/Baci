import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import type { Json } from '@/types/supabase';

export type AssuranceLifecycleEventType =
  | 'activation_reminder_d0'
  | 'activation_reminder_d2'
  | 'activation_reminder_d7'
  | 'activation_reminder_manual'
  | 'policy_issued_notified'
  | 'inspection_reminder_d2'
  | 'inspection_reminder_d5'
  | 'inspection_reminder_manual'
  | 'inspection_completed_notified'
  | 'inspection_failed_notified'
  | 'claim_status_notified'
  | 'expiry_reminder_d30'
  | 'expiry_reminder_d7'
  | 'expiry_reminder_manual'
  | 'policy_expired_notified'
  | 'legacy_linked_notified';

export type AssuranceLifecycleChannel =
  | 'email'
  | 'push'
  | 'email_and_push'
  | 'system';

export interface ClaimAssuranceLifecycleEventInput {
  merchantId: string;
  policyId?: string | null;
  orderId?: string | null;
  orderItemId?: string | null;
  eventType: AssuranceLifecycleEventType;
  dedupeKey: string;
  channel: AssuranceLifecycleChannel;
  recipientEmail?: string | null;
  metadata?: Record<string, unknown>;
}

export type ClaimAssuranceLifecycleEventResult =
  | { claimed: true; id: string }
  | { claimed: false; duplicate: boolean };

/** 15-minute lease after which an unfinalized `pending` claim may be reclaimed. */
export const STALE_PENDING_LEASE_MS = 15 * 60 * 1000;

/**
 * Atomically claims an idempotent lifecycle notification slot before external
 * email/push dispatch. Reclaims previously `failed` rows or abandoned `pending`
 * rows older than `STALE_PENDING_LEASE_MS` with the same `(merchant_id, dedupe_key)`.
 */
export async function claimAssuranceLifecycleEvent(
  supabase: SupabaseClient,
  input: ClaimAssuranceLifecycleEventInput
): Promise<ClaimAssuranceLifecycleEventResult> {
  const { data, error } = await supabase
    .from('assurance_lifecycle_events')
    .insert({
      merchant_id: input.merchantId,
      policy_id: input.policyId ?? null,
      order_id: input.orderId ?? null,
      order_item_id: input.orderItemId ?? null,
      event_type: input.eventType,
      dedupe_key: input.dedupeKey,
      channel: input.channel,
      recipient_email: input.recipientEmail ?? null,
      status: 'pending',
      metadata: (input.metadata ?? {}) as Json,
    })
    .select('id')
    .single();

  if (!error && data?.id) {
    return { claimed: true, id: data.id };
  }

  if (error?.code === '23505') {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const staleCutoffIso = new Date(
      nowMs - STALE_PENDING_LEASE_MS
    ).toISOString();
    const { data: reclaimed, error: reclaimErr } = await supabase
      .from('assurance_lifecycle_events')
      .update({
        status: 'pending',
        channel: input.channel,
        recipient_email: input.recipientEmail ?? null,
        ...(input.metadata ? { metadata: input.metadata as Json } : {}),
        updated_at: nowIso,
      })
      .eq('merchant_id', input.merchantId)
      .eq('dedupe_key', input.dedupeKey)
      .or(
        `status.eq.failed,and(status.eq.pending,updated_at.lt.${staleCutoffIso})`
      )
      .select('id')
      .maybeSingle();

    if (reclaimErr) {
      logger.warn({
        message: 'Failed reclaiming assurance lifecycle event',
        error: reclaimErr,
        merchantId: input.merchantId,
        dedupeKey: input.dedupeKey,
      });
    }
    if (reclaimed?.id) {
      return { claimed: true, id: reclaimed.id };
    }
    return { claimed: false, duplicate: true };
  }

  logger.warn({
    message: 'Failed claiming assurance lifecycle event',
    error,
    merchantId: input.merchantId,
    dedupeKey: input.dedupeKey,
  });
  return { claimed: false, duplicate: false };
}

/** Updates an in-flight lifecycle event row to `sent`, `failed`, or `exhausted`. */
export async function finalizeAssuranceLifecycleEvent(
  supabase: SupabaseClient,
  eventId: string,
  status: 'sent' | 'failed' | 'exhausted',
  options?: {
    channel?: AssuranceLifecycleChannel;
    metadata?: Record<string, unknown>;
  }
): Promise<void> {
  const patch: Record<string, unknown> = {
    status,
    updated_at: new Date().toISOString(),
  };
  if (options?.channel) patch.channel = options.channel;
  if (options?.metadata) patch.metadata = options.metadata as Json;

  const { error } = await supabase
    .from('assurance_lifecycle_events')
    .update(patch)
    .eq('id', eventId);

  if (error) {
    logger.warn({
      message: 'Failed updating assurance lifecycle event status',
      error,
      eventId,
      status,
    });
  }
}

/** Records a retryable `failed` lifecycle event when pre-delivery setup fails. */
export async function recordFailedAssuranceLifecycleEvent(
  supabase: SupabaseClient,
  input: ClaimAssuranceLifecycleEventInput
): Promise<void> {
  const claim = await claimAssuranceLifecycleEvent(supabase, input);
  if (claim.claimed) {
    await finalizeAssuranceLifecycleEvent(supabase, claim.id, 'failed', {
      channel: input.channel,
      metadata: input.metadata,
    });
  }
}
