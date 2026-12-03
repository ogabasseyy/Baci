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
  commit: () => Promise<void>;
  rollback: () => Promise<void>;
}

const NOOP = async () => {
  // No staged edge email claims to commit or roll back.
};

function retentionForRow(row: LiveEdgeEventRow): number {
  const endsAtMs =
    typeof row.ends_at === 'string' ? Date.parse(row.ends_at) : Number.NaN;
  return Number.isFinite(endsAtMs)
    ? endsAtMs + 7 * 24 * 60 * 60 * 1000
    : Number.MAX_SAFE_INTEGER;
}

async function postReindex(
  fetchImpl: typeof fetch,
  endpoint: string,
  secret: string,
  body: Record<string, unknown>
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3_000);
  try {
    return await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secret}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Two-phase edge email reindex: stages fences + provisional email claims before
 * PostgreSQL UPDATE, commits them after UPDATE succeeds, or rolls back both
 * fences and provisional claims if any event or the DB CAS fails.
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
    return { ok: true, commit: NOOP, rollback: NOOP };
  }

  const edgeBaseUrl = getQuizEdgeWorkerUrl();
  const coordinatorSecret = getQuizInternalCoordinatorSecret();
  if (!edgeBaseUrl || !coordinatorSecret) {
    return { ok: true, commit: NOOP, rollback: NOOP };
  }

  const { data, error } = await params.supabase
    .from('quiz_events')
    .select('id, ends_at')
    .eq('merchant_id', params.merchantId)
    .eq('mode', 'live')
    .eq('backend_mode', 'edge_rooms')
    .in('status', ['scheduled', 'active']);

  if (error) return { ok: false, commit: NOOP, rollback: NOOP };
  if (!Array.isArray(data) || data.length === 0) {
    return { ok: true, commit: NOOP, rollback: NOOP };
  }

  const fetchImpl = params.fetchImpl ?? fetch;
  const endpoint = `${edgeBaseUrl.replace(/\/+$/, '')}/api/quiz/admin/edge-admission-sync`;
  const fenceRevisionId = crypto.randomUUID();
  const stagedRows: LiveEdgeEventRow[] = [];

  const rollback = async () => {
    await Promise.all(
      stagedRows.map(async (row) => {
        for (let attempt = 1; attempt <= 3; attempt += 1) {
          try {
            const res = await postReindex(
              fetchImpl,
              endpoint,
              coordinatorSecret,
              {
                action: 'reindex_email',
                eventId: row.id.toLowerCase(),
                customerId: params.customerId,
                ...(newEmailHash ? { normalizedEmailHash: newEmailHash } : {}),
                rollbackFenceRevisionId: fenceRevisionId,
                retentionExpiresAtMs: retentionForRow(row),
              }
            );
            if (res.ok) return;
          } catch {
            // Retry transient rollback failure while fence stays locked.
          }
        }
        logger.error({
          event: 'quiz_edge_customer_email_rollback_failed',
          message:
            'Failed to roll back staged quiz edge email claim after 3 attempts; pending fence remains locked for reconciliation',
          merchantId: params.merchantId,
          customerId: params.customerId,
          eventId: row.id,
        });
      })
    );
  };

  const commit = async () => {
    await Promise.all(
      stagedRows.map(async (row) => {
        for (let attempt = 1; attempt <= 3; attempt += 1) {
          try {
            const res = await postReindex(
              fetchImpl,
              endpoint,
              coordinatorSecret,
              {
                action: 'reindex_email',
                eventId: row.id.toLowerCase(),
                customerId: params.customerId,
                ...(newEmailHash ? { normalizedEmailHash: newEmailHash } : {}),
                ...(oldEmailHash ? { clearEmailHash: oldEmailHash } : {}),
                commitFenceRevisionId: fenceRevisionId,
                retentionExpiresAtMs: retentionForRow(row),
              }
            );
            if (res.ok) return;
          } catch {
            // Retry transient commit failure; staged claim stays fail-closed.
          }
        }
        logger.error({
          event: 'quiz_edge_customer_email_commit_failed',
          message:
            'Failed to promote staged quiz edge email claim after 3 attempts; staged claim remains fail-closed for event retention',
          merchantId: params.merchantId,
          customerId: params.customerId,
          eventId: row.id,
        });
      })
    );
  };

  for (const row of data as LiveEdgeEventRow[]) {
    // Track before dispatch so timed-out/uncertain requests are also rolled back
    // by revisionId (which is idempotent when edge never received the request).
    stagedRows.push(row);
    try {
      const res = await postReindex(fetchImpl, endpoint, coordinatorSecret, {
        action: 'reindex_email',
        eventId: row.id.toLowerCase(),
        customerId: params.customerId,
        ...(newEmailHash ? { normalizedEmailHash: newEmailHash } : {}),
        ...(oldEmailHash ? { clearEmailHash: oldEmailHash } : {}),
        fenceRevisionId,
        stageOnly: true,
        retentionExpiresAtMs: retentionForRow(row),
      });
      if (!res.ok) {
        logger.warn({
          event: 'quiz_edge_customer_email_reindex_failed',
          message:
            'Failed to stage updated customer email on quiz edge admission shards',
          merchantId: params.merchantId,
          customerId: params.customerId,
          eventId: row.id,
          status: res.status,
        });
        await rollback();
        return { ok: false, commit: NOOP, rollback: NOOP };
      }
    } catch {
      logger.warn({
        event: 'quiz_edge_customer_email_reindex_failed',
        message: 'Timed out staging updated customer email on quiz edge',
        merchantId: params.merchantId,
        customerId: params.customerId,
        eventId: row.id,
      });
      await rollback();
      return { ok: false, commit: NOOP, rollback: NOOP };
    }
  }
  return { ok: true, commit, rollback };
}

/**
 * Orchestrates two-phase quiz edge email synchronization around a PostgreSQL
 * customer update, committing staged claims on success and rolling back on error.
 */
export async function updateCustomerWithQuizEdgeEmailSync(params: {
  supabase: SupabaseClient;
  merchantId: string;
  customerId: string;
  existingEmail: string | null | undefined;
  existingUpdatedAt: string;
  nextEmail: string | null | undefined;
  shouldSyncEmail: boolean;
  updates: Record<string, unknown>;
  selectColumns: string;
  fetchImpl?: typeof fetch;
}): Promise<
  | { status: 200; customer: Record<string, unknown> }
  | { status: 409 | 500 | 503; error: string }
> {
  const reindex = params.shouldSyncEmail
    ? await reindexCustomerEmailOnQuizEdge({
        supabase: params.supabase,
        merchantId: params.merchantId,
        customerId: params.customerId,
        previousEmail: params.existingEmail,
        nextEmail: params.nextEmail,
        fetchImpl: params.fetchImpl,
      })
    : { ok: true, commit: NOOP, rollback: NOOP };
  if (!reindex.ok) {
    return {
      status: 503,
      error:
        'Could not synchronize updated customer email with active live quiz events. Please retry.',
    };
  }
  const { data: customer, error } = await params.supabase
    .from('customers')
    .update(params.updates)
    .eq('id', params.customerId)
    .eq('merchant_id', params.merchantId)
    .eq('updated_at', params.existingUpdatedAt)
    .select(params.selectColumns)
    .maybeSingle();

  if (error) {
    await reindex.rollback();
    return { status: 500, error: 'Internal server error' };
  }
  if (!customer) {
    await reindex.rollback();
    return {
      status: 409,
      error: 'Customer was updated by another request. Refresh and try again.',
    };
  }
  await reindex.commit();
  return {
    status: 200,
    customer: customer as unknown as Record<string, unknown>,
  };
}
