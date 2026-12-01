import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import type { Database } from '@/types/supabase';

export type QuizFinalizationClient = SupabaseClient<Database>;

export const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
export const CHUNK_SIZE = 500;
const PUBLISH_TIMEOUT_MS = 15_000;
const STATUS_CHECK_TIMEOUT_MS = 5_000;

export interface FinalizedEdgeEventRow {
  id: string;
  merchant_id: string;
  mode: string;
  status: string;
  ends_at: string;
  question_count: number | null;
}

export interface MaterializedResultRow {
  attempt_id: string;
  customer_id: string;
  leaderboard_username: string | null;
  rank: number;
  score: number;
  attempt_status: string;
  submitted_at: string | null;
  total_time_seconds: number | null;
}

export interface UntypedSelectBuilder {
  eq(column: string, value: unknown): UntypedSelectBuilder;
  in(column: string, values: readonly unknown[]): UntypedSelectBuilder;
  gt(column: string, value: unknown): UntypedSelectBuilder;
  gte(column: string, value: unknown): UntypedSelectBuilder;
  order(column: string, options: { ascending: boolean }): UntypedSelectBuilder;
  limit(count: number): Promise<{
    data: unknown[] | null;
    error: unknown;
    count?: number | null;
  }>;
  range(
    from: number,
    to: number
  ): Promise<{
    data: unknown[] | null;
    error: unknown;
    count?: number | null;
  }>;
}

export interface UntypedTableClient {
  from(table: string): {
    select(
      columns: string,
      options?: { count?: 'exact' | 'planned' | 'estimated'; head?: boolean }
    ): UntypedSelectBuilder;
  };
}

export interface Top100Entry {
  attemptId: string;
  customerId: string;
  userId: string;
  leaderboardUsername: string;
  rank: number;
  score: number;
  status: string;
  submittedAtMs: number | null;
  totalTimeSeconds: number | null;
}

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
): Promise<{ ok: true; map: Map<string, string> } | { ok: false }> {
  const uniqueIds = Array.from(new Set(customerIds));
  const map = new Map<string, string>();
  if (uniqueIds.length === 0) return { ok: true, map };

  for (let i = 0; i < uniqueIds.length; i += CUSTOMER_IN_CHUNK_SIZE) {
    const chunk = uniqueIds.slice(i, i + CUSTOMER_IN_CHUNK_SIZE);
    const { data, error } = await client
      .from('customers')
      .select('id, user_id')
      .in('id', chunk);
    if (error || !data) return { ok: false };

    for (const row of data) {
      if (typeof row.id === 'string' && typeof row.user_id === 'string') {
        map.set(row.id, row.user_id);
      }
    }
  }
  return { ok: true, map };
}

export function mapTop100Entries(
  rows: readonly MaterializedResultRow[],
  userByCustomer: Map<string, string>
): Top100Entry[] {
  return rows.slice(0, 100).map((row) => ({
    attemptId: row.attempt_id,
    customerId: row.customer_id,
    userId: userByCustomer.get(row.customer_id) ?? '',
    leaderboardUsername: row.leaderboard_username ?? 'Player',
    rank: row.rank,
    score: row.score,
    status: row.attempt_status,
    submittedAtMs: row.submitted_at ? Date.parse(row.submitted_at) : null,
    totalTimeSeconds: row.total_time_seconds,
  }));
}

export function buildShardResultRecords(params: {
  event: FinalizedEdgeEventRow;
  rows: readonly MaterializedResultRow[];
  userByCustomer: Map<string, string>;
  awardAttemptIds: Set<string>;
  totalQuestions: number;
  nowMs: number;
  retentionExpiresAtMs: number;
}) {
  return params.rows
    .map((row) => {
      const userId = params.userByCustomer.get(row.customer_id);
      if (!userId) return null;
      return {
        eventId: params.event.id,
        merchantId: params.event.merchant_id,
        attemptId: row.attempt_id,
        userId,
        customerId: row.customer_id,
        leaderboardUsername: row.leaderboard_username ?? 'Player',
        rank: row.rank,
        score: row.score,
        totalQuestions: params.totalQuestions,
        attemptStatus: row.attempt_status,
        submittedAtMs: row.submitted_at
          ? Date.parse(row.submitted_at)
          : params.nowMs,
        totalTimeSeconds: row.total_time_seconds ?? 0,
        hasAward: params.awardAttemptIds.has(row.attempt_id),
        retentionExpiresAtMs: params.retentionExpiresAtMs,
      };
    })
    .filter((rec): rec is NonNullable<typeof rec> => rec !== null);
}

export async function loadTop100ForResume(
  client: QuizFinalizationClient,
  untyped: UntypedTableClient,
  eventId: string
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
    top100: mapTop100Entries(topRows, topUsers.map),
    participantCount: typeof count === 'number' ? count : topRows.length,
  };
}
