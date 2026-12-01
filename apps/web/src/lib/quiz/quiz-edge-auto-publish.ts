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
const PUBLISH_TIMEOUT_MS = 15_000;
const MAX_TRACKED_PUBLISHED_EVENTS = 200;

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

interface FinalizedAttemptRow {
  id: string;
  customer_id: string;
  user_id: string;
  leaderboard_username: string | null;
  final_rank: number | null;
  score: number;
  status: string;
  submitted_at: string | null;
  total_time_seconds: number | null;
}

/**
 * Automatically publishes recently finalized `edge_rooms` quiz events to
 * Cloudflare ResultShardDO (`/api/quiz/admin/materialize-shards`) so returning
 * players read results and leaderboards from Cloudflare with zero Supabase
 * queries per non-winner viewer. Best-effort: never fails the sweep.
 */
export async function syncFinalizedEdgeQuizShards(
  client: QuizFinalizationClient,
  options: { fetchImpl?: typeof fetch; nowMs?: number } = {}
): Promise<{ eventsPublished: number; eventsFailed: number }> {
  const workerUrl = getQuizEdgeWorkerUrl();
  const coordinatorSecret = getQuizInternalCoordinatorSecret();
  if (!workerUrl || !coordinatorSecret) {
    return { eventsPublished: 0, eventsFailed: 0 };
  }

  const nowMs = options.nowMs ?? Date.now();
  const cutoffIso = new Date(nowMs - 24 * 60 * 60 * 1000).toISOString();
  const { data: events, error: eventsError } = await client
    .from('quiz_events')
    .select('id, merchant_id, mode, status, ends_at, question_count')
    .eq('backend_mode', 'edge_rooms')
    .eq('status', 'completed')
    .eq('finalization_state', 'published')
    .gte('ends_at', cutoffIso)
    .order('ends_at', { ascending: false })
    .limit(10);

  if (eventsError || !events || events.length === 0) {
    return { eventsPublished: 0, eventsFailed: 0 };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  let eventsPublished = 0;
  let eventsFailed = 0;

  for (const event of events as unknown as FinalizedEdgeEventRow[]) {
    if (publishedEventIds.has(event.id)) continue;

    const [{ data: attempts, error: attemptsError }, { data: awards }] =
      await Promise.all([
        client
          .from('quiz_attempts')
          .select(
            'id, customer_id, user_id, leaderboard_username, final_rank, score, status, submitted_at, total_time_seconds'
          )
          .eq('event_id', event.id)
          .not('final_rank', 'is', null)
          .order('final_rank', { ascending: true }),
        client
          .from('quiz_prize_awards')
          .select('attempt_id')
          .eq('event_id', event.id),
      ]);

    if (attemptsError || !attempts) {
      eventsFailed += 1;
      continue;
    }

    const awardAttemptIds = new Set(
      ((awards ?? []) as { attempt_id: string | null }[])
        .map((row) => row.attempt_id)
        .filter((id): id is string => Boolean(id))
    );
    const ranked = attempts as unknown as FinalizedAttemptRow[];
    const endsAtMs = Date.parse(event.ends_at);
    const retentionExpiresAtMs = nowMs + RETENTION_MS;
    const totalQuestions = event.question_count ?? 10;

    const top100 = ranked.slice(0, 100).map((row) => ({
      attemptId: row.id,
      customerId: row.customer_id,
      userId: row.user_id,
      leaderboardUsername: row.leaderboard_username ?? 'Player',
      rank: row.final_rank ?? 0,
      score: row.score,
      status: row.status,
      submittedAtMs: row.submitted_at ? Date.parse(row.submitted_at) : null,
      totalTimeSeconds: row.total_time_seconds,
    }));

    const eventMeta = {
      eventId: event.id,
      merchantId: event.merchant_id,
      mode: event.mode === 'live' ? 'live' : 'test',
      eventStatus: 'completed' as const,
      publishedAtMs: nowMs,
      endsAtMs: Number.isFinite(endsAtMs) ? endsAtMs : nowMs,
      participantCount: ranked.length,
      top100,
      retentionExpiresAtMs,
    };

    const records = ranked.map((row) => ({
      eventId: event.id,
      merchantId: event.merchant_id,
      attemptId: row.id,
      userId: row.user_id,
      customerId: row.customer_id,
      leaderboardUsername: row.leaderboard_username ?? 'Player',
      rank: row.final_rank ?? 0,
      score: row.score,
      totalQuestions,
      attemptStatus: row.status,
      submittedAtMs: row.submitted_at ? Date.parse(row.submitted_at) : nowMs,
      totalTimeSeconds: row.total_time_seconds ?? 0,
      hasAward: awardAttemptIds.has(row.id),
      retentionExpiresAtMs,
    }));

    const chunks =
      records.length === 0
        ? [[]]
        : Array.from(
            { length: Math.ceil(records.length / CHUNK_SIZE) },
            (_, idx) => records.slice(idx * CHUNK_SIZE, (idx + 1) * CHUNK_SIZE)
          );

    let failed = false;
    for (let idx = 0; idx < chunks.length; idx += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), PUBLISH_TIMEOUT_MS);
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
              records: chunks[idx],
              initializeEmptyShards: idx === 0,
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
    }

    if (failed) {
      eventsFailed += 1;
    } else {
      trackPublishedEvent(event.id);
      eventsPublished += 1;
    }
  }

  return { eventsPublished, eventsFailed };
}
