import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import {
  getQuizEdgeWorkerUrl,
  getQuizInternalCoordinatorSecret,
} from './quiz-edge-config';
import { hashNormalizedQuizEmail } from './quiz-player-pass';

interface LiveEdgeEventRow {
  id: string;
  ends_at: string | null;
}

/**
 * Reindexes edge email owner shards when a merchant updates a customer's email,
 * covering both origin-synced and edge-only admissions across all scheduled or
 * active live `edge_rooms` events for the merchant.
 */
export async function reindexCustomerEmailOnQuizEdge(params: {
  supabase: SupabaseClient;
  merchantId: string;
  customerId: string;
  previousEmail: string | null | undefined;
  nextEmail: string | null | undefined;
  fetchImpl?: typeof fetch;
}): Promise<boolean> {
  const oldEmailHash = hashNormalizedQuizEmail(params.previousEmail);
  const newEmailHash = hashNormalizedQuizEmail(params.nextEmail);
  if (oldEmailHash === newEmailHash) return true;

  const edgeBaseUrl = getQuizEdgeWorkerUrl();
  const coordinatorSecret = getQuizInternalCoordinatorSecret();
  if (!edgeBaseUrl || !coordinatorSecret) return true;

  const { data, error } = await params.supabase
    .from('quiz_events')
    .select('id, ends_at')
    .eq('merchant_id', params.merchantId)
    .eq('mode', 'live')
    .eq('backend_mode', 'edge_rooms')
    .in('status', ['scheduled', 'active']);

  if (error) return false;
  if (!Array.isArray(data) || data.length === 0) return true;

  const fetchImpl = params.fetchImpl ?? fetch;
  const endpoint = `${edgeBaseUrl.replace(/\/+$/, '')}/api/quiz/admin/edge-admission-sync`;

  for (const row of data as LiveEdgeEventRow[]) {
    const endsAtMs =
      typeof row.ends_at === 'string' ? Date.parse(row.ends_at) : Number.NaN;
    const retentionExpiresAtMs = Number.isFinite(endsAtMs)
      ? endsAtMs + 7 * 24 * 60 * 60 * 1000
      : Number.MAX_SAFE_INTEGER;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3_000);
    try {
      const res = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${coordinatorSecret}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action: 'reindex_email',
          eventId: row.id.toLowerCase(),
          customerId: params.customerId,
          ...(newEmailHash ? { normalizedEmailHash: newEmailHash } : {}),
          ...(oldEmailHash ? { clearEmailHash: oldEmailHash } : {}),
          retentionExpiresAtMs,
        }),
        signal: controller.signal,
      });
      if (!res.ok) {
        logger.warn({
          event: 'quiz_edge_customer_email_reindex_failed',
          message:
            'Failed to reindex updated customer email on quiz edge admission shards',
          merchantId: params.merchantId,
          customerId: params.customerId,
          eventId: row.id,
          status: res.status,
        });
        return false;
      }
    } catch {
      logger.warn({
        event: 'quiz_edge_customer_email_reindex_failed',
        message: 'Timed out reindexing updated customer email on quiz edge',
        merchantId: params.merchantId,
        customerId: params.customerId,
        eventId: row.id,
      });
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
  return true;
}
