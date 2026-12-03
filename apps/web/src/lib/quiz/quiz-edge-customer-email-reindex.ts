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

export interface QuizEdgeEmailReindexResult {
  ok: boolean;
  rollback: () => Promise<void>;
}

const NOOP_ROLLBACK = async () => {
  // No fences installed to roll back.
};

function retentionForRow(row: LiveEdgeEventRow): number {
  const endsAtMs =
    typeof row.ends_at === 'string' ? Date.parse(row.ends_at) : Number.NaN;
  return Number.isFinite(endsAtMs)
    ? endsAtMs + 7 * 24 * 60 * 60 * 1000
    : Number.MAX_SAFE_INTEGER;
}

/**
 * Reindexes edge email owner shards when a merchant updates a customer's email,
 * installing generation-fenced email fences that are rolled back automatically
 * on partial failure or when the caller's subsequent DB update fails.
 */
export async function reindexCustomerEmailOnQuizEdge(params: {
  supabase: SupabaseClient;
  merchantId: string;
  customerId: string;
  previousEmail: string | null | undefined;
  nextEmail: string | null | undefined;
  fetchImpl?: typeof fetch;
}): Promise<QuizEdgeEmailReindexResult> {
  const oldEmailHash = hashNormalizedQuizEmail(params.previousEmail);
  const newEmailHash = hashNormalizedQuizEmail(params.nextEmail);
  if (oldEmailHash === newEmailHash) {
    return { ok: true, rollback: NOOP_ROLLBACK };
  }

  const edgeBaseUrl = getQuizEdgeWorkerUrl();
  const coordinatorSecret = getQuizInternalCoordinatorSecret();
  if (!edgeBaseUrl || !coordinatorSecret) {
    return { ok: true, rollback: NOOP_ROLLBACK };
  }

  const { data, error } = await params.supabase
    .from('quiz_events')
    .select('id, ends_at')
    .eq('merchant_id', params.merchantId)
    .eq('mode', 'live')
    .eq('backend_mode', 'edge_rooms')
    .in('status', ['scheduled', 'active']);

  if (error) return { ok: false, rollback: NOOP_ROLLBACK };
  if (!Array.isArray(data) || data.length === 0) {
    return { ok: true, rollback: NOOP_ROLLBACK };
  }

  const fetchImpl = params.fetchImpl ?? fetch;
  const endpoint = `${edgeBaseUrl.replace(/\/+$/, '')}/api/quiz/admin/edge-admission-sync`;
  const fenceRevisionId = crypto.randomUUID();
  const installedRows: LiveEdgeEventRow[] = [];

  const rollback = async () => {
    await Promise.allSettled(
      installedRows.map(async (row) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 3_000);
        try {
          await fetchImpl(endpoint, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${coordinatorSecret}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              action: 'reindex_email',
              eventId: row.id.toLowerCase(),
              customerId: params.customerId,
              rollbackFenceRevisionId: fenceRevisionId,
              retentionExpiresAtMs: retentionForRow(row),
            }),
            signal: controller.signal,
          });
        } finally {
          clearTimeout(timer);
        }
      })
    );
  };

  for (const row of data as LiveEdgeEventRow[]) {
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
          fenceRevisionId,
          retentionExpiresAtMs: retentionForRow(row),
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
        await rollback();
        return { ok: false, rollback: NOOP_ROLLBACK };
      }
      installedRows.push(row);
    } catch {
      logger.warn({
        event: 'quiz_edge_customer_email_reindex_failed',
        message: 'Timed out reindexing updated customer email on quiz edge',
        merchantId: params.merchantId,
        customerId: params.customerId,
        eventId: row.id,
      });
      await rollback();
      return { ok: false, rollback: NOOP_ROLLBACK };
    } finally {
      clearTimeout(timer);
    }
  }
  return { ok: true, rollback };
}
