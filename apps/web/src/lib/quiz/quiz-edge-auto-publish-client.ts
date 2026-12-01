import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import type { Database } from '@/types/supabase';
import type { UntypedTableClient } from './quiz-edge-auto-publish-mapper';

import { pushEventPrivacyStateIfChanged } from './quiz-edge-sync-cursor';

export type QuizFinalizationClient = SupabaseClient<Database>;

export const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
export const CHUNK_SIZE = 500;
const PUBLISH_TIMEOUT_MS = 15_000;
const STATUS_CHECK_TIMEOUT_MS = 5_000;

export async function getEdgeMaterializationStatus(params: {
  workerUrl: string;
  coordinatorSecret: string;
  eventId: string;
  fetchImpl: typeof fetch;
  timeoutMs?: number;
}): Promise<
  { ok: true; materialized: boolean; nextOffset: number } | { ok: false }
> {
  const effectiveTimeout = Math.max(
    1,
    Math.min(
      STATUS_CHECK_TIMEOUT_MS,
      params.timeoutMs ?? STATUS_CHECK_TIMEOUT_MS
    )
  );
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), effectiveTimeout);
  try {
    const res = await params.fetchImpl(
      `${params.workerUrl}/api/quiz/admin/materialize-shards?eventId=${encodeURIComponent(params.eventId)}`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${params.coordinatorSecret}`,
          Accept: 'application/json',
        },
        signal: controller.signal,
      }
    );
    if (!res.ok) return { ok: false };
    const body = (await res.json().catch(() => null)) as {
      materialized?: unknown;
      nextOffset?: unknown;
    } | null;
    return {
      ok: true,
      materialized: body?.materialized === true,
      nextOffset:
        typeof body?.nextOffset === 'number' &&
        Number.isFinite(body.nextOffset) &&
        body.nextOffset >= 0
          ? Math.trunc(body.nextOffset)
          : 0,
    };
  } catch {
    return { ok: false };
  } finally {
    clearTimeout(timer);
  }
}

export async function stageAndCommitShardPage(params: {
  workerUrl: string;
  coordinatorSecret: string;
  eventId: string;
  eventMeta: Record<string, unknown>;
  records: unknown[];
  isFinalPage: boolean;
  nextOffset: number;
  retentionExpiresAtMs: number;
  publishedStatus: 'completed' | 'cancelled';
  fetchImpl: typeof fetch;
  remainingBudgetMs: () => number;
}): Promise<'completed' | 'continued' | 'paused' | 'failed'> {
  if (params.records.length > 0 || !params.isFinalPage) {
    const budget = params.remainingBudgetMs();
    if (budget <= 0) return 'paused';
    const staged = await postEdgeShardBatch({
      workerUrl: params.workerUrl,
      coordinatorSecret: params.coordinatorSecret,
      eventId: params.eventId,
      payload: {
        eventMeta: params.eventMeta,
        records: params.records,
        initializeEmptyShards: false,
        publishMetadata: false,
        nextOffset: params.nextOffset,
        markComplete: false,
      },
      fetchImpl: params.fetchImpl,
      timeoutMs: budget,
    });
    if (!staged) return 'failed';
  }
  if (!params.isFinalPage) return 'continued';
  const commitBudget = params.remainingBudgetMs();
  if (commitBudget <= 0) return 'paused';
  const committed = await postEdgeShardBatch({
    workerUrl: params.workerUrl,
    coordinatorSecret: params.coordinatorSecret,
    eventId: params.eventId,
    payload: {
      eventMeta: params.eventMeta,
      records: [],
      initializeEmptyShards: true,
      publishMetadata: true,
      nextOffset: params.nextOffset,
      markComplete: true,
    },
    fetchImpl: params.fetchImpl,
    timeoutMs: commitBudget,
  });
  if (!committed) return 'failed';
  // Activate the shared coordinator commit marker only after all shards succeed.
  const activated = await pushEventPrivacyStateIfChanged({
    workerUrl: params.workerUrl,
    coordinatorSecret: params.coordinatorSecret,
    eventId: params.eventId,
    suppressedAttemptIds: [],
    deletedCustomerIds: [],
    mode: 'append',
    retentionExpiresAtMs: params.retentionExpiresAtMs,
    publishedStatus: params.publishedStatus,
    cacheKeySuffix: 'publish_gate',
    fetchImpl: params.fetchImpl,
    timeoutMs: Math.max(1_000, params.remainingBudgetMs()),
  });
  return activated ? 'completed' : 'failed';
}

export async function postEdgeShardBatch(params: {
  workerUrl: string;
  coordinatorSecret: string;
  eventId: string;
  payload: Record<string, unknown>;
  fetchImpl: typeof fetch;
  timeoutMs: number;
}): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    Math.max(1, Math.min(PUBLISH_TIMEOUT_MS, params.timeoutMs))
  );
  try {
    const res = await params.fetchImpl(
      `${params.workerUrl}/api/quiz/admin/materialize-shards`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.coordinatorSecret}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(params.payload),
        signal: controller.signal,
      }
    );
    return res.ok;
  } catch (error) {
    logger.error({
      error: error instanceof Error ? error.message : 'unknown',
      event: 'quiz_edge_auto_publish_error',
      eventId: params.eventId,
      message: 'Auto-publishing finalized edge quiz shards failed',
    });
    return false;
  } finally {
    clearTimeout(timer);
  }
}

const CUSTOMER_IN_CHUNK_SIZE = 100;

export async function resolveCustomerUserIds(
  client: QuizFinalizationClient,
  customerIds: readonly string[]
): Promise<
  | { ok: true; map: Map<string, string>; deletedCustomerIds: Set<string> }
  | { ok: false }
> {
  const uniqueIds = Array.from(new Set(customerIds));
  const map = new Map<string, string>();
  const deletedCustomerIds = new Set<string>();
  if (uniqueIds.length === 0) return { ok: true, map, deletedCustomerIds };

  for (let i = 0; i < uniqueIds.length; i += CUSTOMER_IN_CHUNK_SIZE) {
    const chunk = uniqueIds.slice(i, i + CUSTOMER_IN_CHUNK_SIZE);
    const { data, error } = await client
      .from('customers')
      .select('id, user_id, deleted_at')
      .in('id', chunk);
    if (error || !data) return { ok: false };

    for (const row of data) {
      if (typeof row.id === 'string' && typeof row.user_id === 'string') {
        map.set(row.id, row.user_id);
      }
      if (typeof row.id === 'string' && row.deleted_at) {
        deletedCustomerIds.add(row.id);
      }
    }
  }
  return { ok: true, map, deletedCustomerIds };
}

const FINALIZED_STATES = ['awarded', 'no_winner', 'test_published'] as const;

export function fetchMaterializedResultsPage(
  untyped: UntypedTableClient,
  eventId: string,
  offset: number
) {
  return untyped
    .from('quiz_event_results_v2')
    .select(
      'attempt_id, customer_id, leaderboard_username, rank, score, attempt_status, submitted_at, total_time_seconds',
      offset === 0 ? { count: 'exact' } : undefined
    )
    .eq('event_id', eventId)
    .order('rank', { ascending: true })
    .range(offset, offset + CHUNK_SIZE - 1);
}

export function fetchFinalizedEdgeEventsPage(
  untyped: UntypedTableClient,
  cutoffIso: string,
  cursorId: string | null,
  pageSize: number
): Promise<{ data: unknown[] | null; error: unknown }> {
  let query = untyped
    .from('quiz_events')
    .select(
      'id, merchant_id, mode, status, ends_at, question_count, compliance_verified, regulatory_basis, regulatory_jurisdiction, regulatory_evidence_ref, rules_version'
    )
    .eq('backend_mode', 'edge_rooms')
    .eq('status', 'completed')
    .in('finalization_state', FINALIZED_STATES)
    .gte('ends_at', cutoffIso)
    .order('id', { ascending: true });
  if (cursorId) {
    query = query.gt('id', cursorId);
  }
  return query.limit(pageSize);
}

export async function fetchAllEventAttemptIds(
  client: QuizFinalizationClient,
  table: 'quiz_awards' | 'quiz_leaderboard_identity_suppressions',
  eventId: string
): Promise<{ ok: true; ids: Set<string> } | { ok: false }> {
  const ids = new Set<string>();
  let offset = 0;
  for (;;) {
    const { data, error } = await client
      .from(table)
      .select('attempt_id')
      .eq('event_id', eventId)
      .order('attempt_id', { ascending: true })
      .range(offset, offset + CHUNK_SIZE - 1);
    if (error || !data) return { ok: false };
    for (const row of data) {
      if (row.attempt_id) ids.add(row.attempt_id);
    }
    if (data.length < CHUNK_SIZE) break;
    offset += data.length;
  }
  return { ok: true, ids };
}

export async function loadEventAttemptSets(
  client: QuizFinalizationClient,
  eventId: string
): Promise<
  | {
      ok: true;
      awardAttemptIds: Set<string>;
      suppressedAttemptIds: Set<string>;
    }
  | { ok: false }
> {
  const [awards, suppressions] = await Promise.all([
    fetchAllEventAttemptIds(client, 'quiz_awards', eventId),
    fetchAllEventAttemptIds(
      client,
      'quiz_leaderboard_identity_suppressions',
      eventId
    ),
  ]);
  if (!awards.ok || !suppressions.ok) return { ok: false };
  return {
    ok: true,
    awardAttemptIds: awards.ids,
    suppressedAttemptIds: suppressions.ids,
  };
}
