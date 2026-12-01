import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import type { Database } from '@/types/supabase';
import {
  getQuizEdgeWorkerUrl,
  getQuizInternalCoordinatorSecret,
} from './quiz-edge-config';

type QuizFinalizationClient = SupabaseClient<Database>;

const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const CHUNK_SIZE = 500;
const EVENTS_PAGE_SIZE = 20;
const MAX_EVENTS_PER_SWEEP = 200;
const PUBLISH_TIMEOUT_MS = 15_000;
const STATUS_CHECK_TIMEOUT_MS = 5_000;
const MAX_TRACKED_PUBLISHED_EVENTS = 200;
const FINALIZED_STATES = ['awarded', 'no_winner', 'test_published'] as const;

/**
 * L1 fast-path cache only. Authoritative idempotency is checked against the
 * Cloudflare ResultShardDO (`GET /api/quiz/admin/materialize-shards?eventId=`)
 * so serverless cold starts and evictions do not re-publish completed events.
 */
const publishedEventIds = new Set<string>();

export function resetPublishedEdgeEventsForTests(): void {
  publishedEventIds.clear();
}

function trackPublishedEvent(eventId: string): void {
  if (publishedEventIds.size >= MAX_TRACKED_PUBLISHED_EVENTS) {
    const oldest = publishedEventIds.values().next().value;
    if (oldest) publishedEventIds.delete(oldest);
  }
  publishedEventIds.add(eventId);
}

interface FinalizedEdgeEventRow {
  id: string;
  merchant_id: string;
  mode: string;
  status: string;
  ends_at: string;
  question_count: number | null;
}

interface MaterializedResultRow {
  attempt_id: string;
  customer_id: string;
  leaderboard_username: string | null;
  rank: number;
  score: number;
  attempt_status: string;
  submitted_at: string | null;
  total_time_seconds: number | null;
}

interface UntypedSelectBuilder {
  eq(column: string, value: unknown): UntypedSelectBuilder;
  in(column: string, values: readonly unknown[]): UntypedSelectBuilder;
  gte(column: string, value: unknown): UntypedSelectBuilder;
  order(column: string, options: { ascending: boolean }): UntypedSelectBuilder;
  range(
    from: number,
    to: number
  ): Promise<{
    data: unknown[] | null;
    error: unknown;
    count?: number | null;
  }>;
}

interface UntypedTableClient {
  from(table: string): {
    select(
      columns: string,
      options?: { count?: 'exact' | 'planned' | 'estimated'; head?: boolean }
    ): UntypedSelectBuilder;
  };
}

async function isAlreadyMaterializedOnEdge(params: {
  workerUrl: string;
  coordinatorSecret: string;
  eventId: string;
  fetchImpl: typeof fetch;
  timeoutMs?: number;
}): Promise<{ ok: true; materialized: boolean } | { ok: false }> {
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
    } | null;
    return { ok: true, materialized: body?.materialized === true };
  } catch {
    return { ok: false };
  } finally {
    clearTimeout(timer);
  }
}

async function resolveCustomerUserIds(
  client: QuizFinalizationClient,
  customerIds: readonly string[]
): Promise<{ ok: true; map: Map<string, string> } | { ok: false }> {
  const uniqueIds = Array.from(new Set(customerIds));
  const map = new Map<string, string>();
  if (uniqueIds.length === 0) return { ok: true, map };

  const { data, error } = await client
    .from('customers')
    .select('id, user_id')
    .in('id', uniqueIds);
  if (error || !data) return { ok: false };

  for (const row of data) {
    if (typeof row.id === 'string' && typeof row.user_id === 'string') {
      map.set(row.id, row.user_id);
    }
  }
  return { ok: true, map };
}

/**
 * Automatically publishes recently finalized `edge_rooms` quiz events to
 * Cloudflare ResultShardDO (`/api/quiz/admin/materialize-shards`) using
 * bounded paginated reads from `quiz_event_results_v2` so returning players
 * read results and leaderboards from Cloudflare with zero Supabase queries per
 * non-winner viewer. Best-effort: never fails the sweep.
 */
export async function syncFinalizedEdgeQuizShards(
  client: QuizFinalizationClient,
  options: {
    fetchImpl?: typeof fetch;
    nowMs?: number;
    deadlineMs?: number;
  } = {}
): Promise<{ eventsPublished: number; eventsFailed: number }> {
  const workerUrl = getQuizEdgeWorkerUrl();
  const coordinatorSecret = getQuizInternalCoordinatorSecret();
  if (!workerUrl || !coordinatorSecret) {
    return { eventsPublished: 0, eventsFailed: 0 };
  }

  const nowMs = options.nowMs ?? Date.now();
  const cutoffIso = new Date(nowMs - RETENTION_MS).toISOString();
  const fetchImpl = options.fetchImpl ?? fetch;
  const untyped = client as unknown as UntypedTableClient;
  const remainingBudgetMs = () =>
    options.deadlineMs !== undefined
      ? options.deadlineMs - Date.now()
      : Number.POSITIVE_INFINITY;

  let eventsPublished = 0;
  let eventsFailed = 0;

  for (
    let eventOffset = 0;
    eventOffset < MAX_EVENTS_PER_SWEEP && remainingBudgetMs() > 0;
    eventOffset += EVENTS_PAGE_SIZE
  ) {
    const { data: rawEvents, error: eventsError } = await untyped
      .from('quiz_events')
      .select('id, merchant_id, mode, status, ends_at, question_count')
      .eq('backend_mode', 'edge_rooms')
      .eq('status', 'completed')
      .in('finalization_state', FINALIZED_STATES)
      .gte('ends_at', cutoffIso)
      .order('ends_at', { ascending: false })
      .range(eventOffset, eventOffset + EVENTS_PAGE_SIZE - 1);

    if (eventsError || !rawEvents || rawEvents.length === 0) {
      break;
    }

    const events = rawEvents as FinalizedEdgeEventRow[];

    for (const event of events) {
      if (remainingBudgetMs() <= 0) break;
      if (publishedEventIds.has(event.id)) continue;

      const edgeStatus = await isAlreadyMaterializedOnEdge({
        workerUrl,
        coordinatorSecret,
        eventId: event.id,
        fetchImpl,
        timeoutMs: remainingBudgetMs(),
      });
      if (!edgeStatus.ok) {
        eventsFailed += 1;
        continue;
      }
      if (edgeStatus.materialized) {
        trackPublishedEvent(event.id);
        continue;
      }

      const { data: awards, error: awardsError } = await client
        .from('quiz_awards')
        .select('attempt_id')
        .eq('event_id', event.id);

      if (awardsError) {
        eventsFailed += 1;
        continue;
      }

      const awardAttemptIds = new Set(
        (awards ?? [])
          .map((row) => row.attempt_id)
          .filter((id): id is string => Boolean(id))
      );

      const endsAtMs = Date.parse(event.ends_at);
      const retentionExpiresAtMs = nowMs + RETENTION_MS;
      const totalQuestions = event.question_count ?? 10;

      let failed = false;
      let pageIndex = 0;
      let top100: {
        attemptId: string;
        customerId: string;
        userId: string;
        leaderboardUsername: string;
        rank: number;
        score: number;
        status: string;
        submittedAtMs: number | null;
        totalTimeSeconds: number | null;
      }[] = [];
      let participantCount = 0;

      for (;;) {
        const from = pageIndex * CHUNK_SIZE;
        const to = from + CHUNK_SIZE - 1;
        const {
          data: rawPage,
          error: resultsError,
          count,
        } = await untyped
          .from('quiz_event_results_v2')
          .select(
            'attempt_id, customer_id, leaderboard_username, rank, score, attempt_status, submitted_at, total_time_seconds',
            pageIndex === 0 ? { count: 'exact' } : undefined
          )
          .eq('event_id', event.id)
          .order('rank', { ascending: true })
          .range(from, to);

        if (resultsError || !rawPage) {
          failed = true;
          break;
        }

        const pageRows = rawPage as MaterializedResultRow[];
        if (pageIndex > 0 && pageRows.length === 0) {
          break;
        }

        const customerMapRes = await resolveCustomerUserIds(
          client,
          pageRows.map((row) => row.customer_id)
        );
        if (!customerMapRes.ok) {
          failed = true;
          break;
        }
        const userByCustomer = customerMapRes.map;

        if (pageIndex === 0) {
          participantCount =
            typeof count === 'number' ? count : pageRows.length;
          top100 = pageRows.slice(0, 100).map((row) => ({
            attemptId: row.attempt_id,
            customerId: row.customer_id,
            userId: userByCustomer.get(row.customer_id) ?? '',
            leaderboardUsername: row.leaderboard_username ?? 'Player',
            rank: row.rank,
            score: row.score,
            status: row.attempt_status,
            submittedAtMs: row.submitted_at
              ? Date.parse(row.submitted_at)
              : null,
            totalTimeSeconds: row.total_time_seconds,
          }));
        }

        const eventMeta = {
          eventId: event.id,
          merchantId: event.merchant_id,
          mode: event.mode === 'live' ? 'live' : 'test',
          eventStatus: 'completed' as const,
          publishedAtMs: nowMs,
          endsAtMs: Number.isFinite(endsAtMs) ? endsAtMs : nowMs,
          participantCount,
          top100,
          retentionExpiresAtMs,
        };

        const records = pageRows
          .map((row) => {
            const userId = userByCustomer.get(row.customer_id);
            if (!userId) return null;
            return {
              eventId: event.id,
              merchantId: event.merchant_id,
              attemptId: row.attempt_id,
              userId,
              customerId: row.customer_id,
              leaderboardUsername: row.leaderboard_username ?? 'Player',
              rank: row.rank,
              score: row.score,
              totalQuestions,
              attemptStatus: row.attempt_status,
              submittedAtMs: row.submitted_at
                ? Date.parse(row.submitted_at)
                : nowMs,
              totalTimeSeconds: row.total_time_seconds ?? 0,
              hasAward: awardAttemptIds.has(row.attempt_id),
              retentionExpiresAtMs,
            };
          })
          .filter((rec): rec is NonNullable<typeof rec> => rec !== null);

        const isFinalPage = pageRows.length < CHUNK_SIZE;
        const budget = remainingBudgetMs();
        if (budget <= 0) {
          failed = true;
          break;
        }
        const controller = new AbortController();
        const timer = setTimeout(
          () => controller.abort(),
          Math.max(1, Math.min(PUBLISH_TIMEOUT_MS, budget))
        );
        try {
          const res = await fetchImpl(
            `${workerUrl}/api/quiz/admin/materialize-shards`,
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${coordinatorSecret}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                eventMeta,
                records,
                initializeEmptyShards: pageIndex === 0,
                markComplete: isFinalPage,
              }),
              signal: controller.signal,
            }
          );
          if (!res.ok) {
            failed = true;
            break;
          }
        } catch (error) {
          logger.error({
            error: error instanceof Error ? error.message : 'unknown',
            event: 'quiz_edge_auto_publish_error',
            eventId: event.id,
            message: 'Auto-publishing finalized edge quiz shards failed',
          });
          failed = true;
          break;
        } finally {
          clearTimeout(timer);
        }

        if (isFinalPage) {
          break;
        }
        pageIndex += 1;
      }

      if (failed) {
        eventsFailed += 1;
      } else {
        trackPublishedEvent(event.id);
        eventsPublished += 1;
      }
    }

    if (events.length < EVENTS_PAGE_SIZE) {
      break;
    }
  }

  return { eventsPublished, eventsFailed };
}
