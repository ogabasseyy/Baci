import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import type { Database } from '@/types/supabase';
import {
  type MaterializedResultRow,
  mapTop100Entries,
  type Top100Entry,
  type UntypedTableClient,
} from './quiz-edge-auto-publish-mapper';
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
    .select('id, merchant_id, mode, status, ends_at, question_count')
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
  const [
    { data: awards, error: awardsError },
    { data: suppressions, error: suppressionsError },
  ] = await Promise.all([
    client.from('quiz_awards').select('attempt_id').eq('event_id', eventId),
    client
      .from('quiz_leaderboard_identity_suppressions')
      .select('attempt_id')
      .eq('event_id', eventId),
  ]);
  if (awardsError || suppressionsError) return { ok: false };
  const toSet = (rows: Array<{ attempt_id: string | null }> | null) =>
    new Set(
      (rows ?? []).map((r) => r.attempt_id).filter((id): id is string => !!id)
    );
  return {
    ok: true,
    awardAttemptIds: toSet(awards),
    suppressedAttemptIds: toSet(suppressions),
  };
}

export async function refreshMaterializedEventPrivacy(params: {
  client: QuizFinalizationClient;
  untyped: UntypedTableClient;
  eventId: string;
  workerUrl: string;
  coordinatorSecret: string;
  fetchImpl: typeof fetch;
  remainingBudgetMs: () => number;
}): Promise<void> {
  const { data: suppressions, error: suppressionsError } = await params.client
    .from('quiz_leaderboard_identity_suppressions')
    .select('attempt_id')
    .eq('event_id', params.eventId);
  if (suppressionsError) return;

  const deletedCustomerIds = new Set<string>();
  let offset = 0;
  for (;;) {
    if (params.remainingBudgetMs() <= 0) return;
    const { data: rawPage, error: pageError } = await params.untyped
      .from('quiz_event_results_v2')
      .select('customer_id')
      .eq('event_id', params.eventId)
      .order('rank', { ascending: true })
      .range(offset, offset + CHUNK_SIZE - 1);
    if (pageError || !rawPage) return;
    const rows = rawPage as Array<{ customer_id: string }>;
    const resolved = await resolveCustomerUserIds(
      params.client,
      rows.map((row) => row.customer_id)
    );
    if (!resolved.ok) return;
    for (const id of resolved.deletedCustomerIds) deletedCustomerIds.add(id);
    if (rows.length < CHUNK_SIZE) break;
    offset += rows.length;
  }

  await pushEventPrivacyStateIfChanged({
    workerUrl: params.workerUrl,
    coordinatorSecret: params.coordinatorSecret,
    eventId: params.eventId,
    suppressedAttemptIds: (suppressions ?? [])
      .map((row) => row.attempt_id)
      .filter((id): id is string => Boolean(id)),
    deletedCustomerIds: Array.from(deletedCustomerIds),
    fetchImpl: params.fetchImpl,
    timeoutMs: params.remainingBudgetMs(),
  });
}

export async function loadTop100ForResume(
  client: QuizFinalizationClient,
  untyped: UntypedTableClient,
  eventId: string,
  suppressedAttemptIds: Set<string>
): Promise<
  { ok: true; top100: Top100Entry[]; participantCount: number } | { ok: false }
> {
  const { data, error, count } = await untyped
    .from('quiz_event_results_v2')
    .select(
      'attempt_id, customer_id, leaderboard_username, rank, score, attempt_status, submitted_at, total_time_seconds',
      { count: 'exact' }
    )
    .eq('event_id', eventId)
    .order('rank', { ascending: true })
    .range(0, 99);
  if (error || !data) return { ok: false };
  const topRows = data as MaterializedResultRow[];
  const topUsers = await resolveCustomerUserIds(
    client,
    topRows.map((row) => row.customer_id)
  );
  if (!topUsers.ok) return { ok: false };
  return {
    ok: true,
    top100: mapTop100Entries(
      topRows,
      topUsers.map,
      topUsers.deletedCustomerIds,
      suppressedAttemptIds
    ),
    participantCount: typeof count === 'number' ? count : topRows.length,
  };
}
