import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import type { Database } from '@/types/supabase';
import {
  type FinalizedEdgeEventRow,
  isFinalizedEventRegulatoryReady,
  parseFinalizedEventCursor,
  type UntypedTableClient,
} from './quiz-edge-auto-publish-mapper';

export type QuizFinalizationClient = SupabaseClient<Database>;

export const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
export const CHUNK_SIZE = 500;
const PUBLISH_TIMEOUT_MS = 15_000;
const CUSTOMER_IN_CHUNK_SIZE = 100;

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

export const FINALIZED_STATES = new Set([
  'awarded',
  'no_winner',
  'test_published',
]);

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

export function fetchMaterializedResultsPage(
  untyped: UntypedTableClient,
  eventId: string,
  lastRank: number
) {
  let query = untyped
    .from('quiz_event_results_v2')
    .select(
      'attempt_id, customer_id, leaderboard_username, rank, score, attempt_status, submitted_at, total_time_seconds',
      lastRank === 0 ? { count: 'exact' } : undefined
    )
    .eq('event_id', eventId)
    .order('rank', { ascending: true });
  if (lastRank > 0) {
    query = query.gt('rank', lastRank);
  }
  return query.limit(CHUNK_SIZE);
}

export function fetchFinalizedEdgeEventsPage(
  untyped: UntypedTableClient,
  cutoffIso: string,
  cursor: string | null,
  pageSize: number,
  signal?: AbortSignal
): Promise<{ data: unknown[] | null; error: unknown }> {
  // Match the archive reader's persisted close horizon for late seals.
  const retained = `ends_at.gte.${cutoffIso},and(admission_settlement_version.eq.v2_edge_manifest,edge_persisted_close_at.gte.${cutoffIso})`;
  const parsed = parseFinalizedEventCursor(cursor);
  const filter = parsed
    ? `and(or(${retained}),or(updated_at.gt.${parsed.updatedAt},and(updated_at.eq.${parsed.updatedAt},id.gt.${parsed.id})))`
    : retained;
  const query = untyped
    .from('quiz_events')
    .select(
      signal
        ? 'id'
        : 'id, merchant_id, mode, status, finalization_state, admission_settlement_version, ends_at, edge_persisted_close_at, updated_at, results_published_at, question_count, compliance_verified, regulatory_basis, regulatory_jurisdiction, regulatory_evidence_ref, rules_version'
    )
    .eq('backend_mode', 'edge_rooms')
    .in('status', ['completed', 'cancelled'])
    .or(filter);
  if (signal) return query.abortSignal(signal).limit(pageSize);
  return query
    .order('updated_at', { ascending: true })
    .order('id', { ascending: true })
    .limit(pageSize);
}

export async function fetchAllEventAttemptIds(
  client: QuizFinalizationClient,
  table:
    | 'quiz_awards'
    | 'quiz_leaderboard_identity_suppressions'
    | 'quiz_edge_effective_identity_suppressions',
  eventId: string
): Promise<{ ok: true; ids: Set<string> } | { ok: false }> {
  const ids = new Set<string>();
  let offset = 0;
  for (;;) {
    const rows =
      table === 'quiz_edge_effective_identity_suppressions'
        ? (client as unknown as UntypedTableClient).from(table)
        : client.from(table);
    const { data, error } = await rows
      .select('attempt_id')
      .eq('event_id', eventId)
      .order('attempt_id', { ascending: true })
      .range(offset, offset + CHUNK_SIZE - 1);
    if (error || !data) return { ok: false };
    for (const row of data) {
      if (
        row &&
        typeof row === 'object' &&
        'attempt_id' in row &&
        typeof row.attempt_id === 'string' &&
        row.attempt_id
      ) {
        ids.add(row.attempt_id);
      }
    }
    if (data.length < CHUNK_SIZE) break;
    offset += data.length;
  }
  return { ok: true, ids };
}

export function fetchEventPrivacySuppressionIds(params: {
  client: QuizFinalizationClient;
  eventId: string;
  manifestSettlement?: boolean;
}) {
  return fetchAllEventAttemptIds(
    params.client,
    params.manifestSettlement
      ? 'quiz_edge_effective_identity_suppressions'
      : 'quiz_leaderboard_identity_suppressions',
    params.eventId
  );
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

export async function revalidateEventForEdgeActivation(
  client: QuizFinalizationClient,
  eventId: string
): Promise<'completed' | 'cancelled' | 'blocked'> {
  const { data, error } = await client
    .from('quiz_events')
    .select(
      'id, merchant_id, mode, status, ends_at, updated_at, question_count, results_published_at, finalization_state, compliance_verified, regulatory_basis, regulatory_jurisdiction, regulatory_evidence_ref, rules_version'
    )
    .eq('id', eventId)
    .limit(1);
  if (error || !data || data.length === 0) return 'blocked';
  const row = data[0] as unknown as FinalizedEdgeEventRow;
  if (row.status === 'cancelled') return 'cancelled';
  if (row.status !== 'completed') return 'blocked';
  return isFinalizedEventRegulatoryReady(row) ? 'completed' : 'blocked';
}
