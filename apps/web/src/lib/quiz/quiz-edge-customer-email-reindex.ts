import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import {
  getQuizEdgeWorkerUrl,
  getQuizInternalCoordinatorSecret,
} from './quiz-edge-config';
import {
  hashNormalizedQuizEmail,
  syncOriginAdmissionToEdge,
} from './quiz-player-pass';

interface AdmittedEdgeEventRow {
  id: string;
  event_id: string;
  user_id: string | null;
  device_hash: string | null;
  quiz_events:
    | { ends_at?: string | null }
    | Array<{ ends_at?: string | null }>
    | null;
}

/**
 * Reindexes edge email owner shards when a merchant updates an already-admitted
 * customer's email so live edge check-ins enforce the same normalized-email
 * uniqueness as PostgreSQL `check_in_quiz_event_v2`.
 */
export async function reindexCustomerEmailOnQuizEdge(params: {
  supabase: SupabaseClient;
  merchantId: string;
  customerId: string;
  previousEmail: string | null | undefined;
  nextEmail: string | null | undefined;
}): Promise<void> {
  const oldEmailHash = hashNormalizedQuizEmail(params.previousEmail);
  const newEmailHash = hashNormalizedQuizEmail(params.nextEmail);
  if (oldEmailHash === newEmailHash) return;

  const edgeBaseUrl = getQuizEdgeWorkerUrl();
  const coordinatorSecret = getQuizInternalCoordinatorSecret();
  if (!edgeBaseUrl || !coordinatorSecret) return;

  const { data, error } = await params.supabase
    .from('quiz_event_admissions')
    .select(
      'id, event_id, user_id, device_hash, quiz_events!inner(ends_at, mode, backend_mode, status)'
    )
    .eq('customer_id', params.customerId)
    .eq('merchant_id', params.merchantId)
    .eq('status', 'admitted')
    .eq('quiz_events.mode', 'live')
    .eq('quiz_events.backend_mode', 'edge_rooms')
    .in('quiz_events.status', ['scheduled', 'active']);

  if (error || !Array.isArray(data) || data.length === 0) return;

  for (const row of data as AdmittedEdgeEventRow[]) {
    if (!row.user_id || !row.device_hash) continue;
    const ev = Array.isArray(row.quiz_events)
      ? row.quiz_events[0]
      : row.quiz_events;
    const endsAtMs =
      typeof ev?.ends_at === 'string' ? Date.parse(ev.ends_at) : Number.NaN;
    const retentionExpiresAtMs = Number.isFinite(endsAtMs)
      ? endsAtMs + 7 * 24 * 60 * 60 * 1000
      : Number.MAX_SAFE_INTEGER;
    const res = await syncOriginAdmissionToEdge({
      edgeBaseUrl,
      coordinatorSecret,
      eventId: row.event_id.toLowerCase(),
      merchantId: params.merchantId,
      customerId: params.customerId,
      userId: row.user_id,
      admissionId: row.id,
      deviceHash: row.device_hash,
      checkInRequestId: randomUUID(),
      ...(newEmailHash ? { normalizedEmailHash: newEmailHash } : {}),
      ...(oldEmailHash ? { clearEmailHash: oldEmailHash } : {}),
      retentionExpiresAtMs,
    });
    if (!res.ok) {
      logger.warn({
        event: 'quiz_edge_customer_email_reindex_failed',
        message:
          'Failed to reindex updated customer email on quiz edge admission shards',
        merchantId: params.merchantId,
        customerId: params.customerId,
        eventId: row.event_id,
        code: res.code,
      });
    }
  }
}
