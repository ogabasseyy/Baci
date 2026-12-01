import { quizV2EventSchema } from '@baci/shared/schemas';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { QuizSupabaseClient } from '@/app/api/merchant/quiz/generate/quiz-generate-helpers';
import { logger } from '@/lib/logger';
import type { Database } from '@/types/supabase';
import {
  getQuizEdgeWorkerUrl,
  getQuizInternalCoordinatorSecret,
} from './quiz-edge-config';

export interface QuizEdgeEventsSnapshotInput {
  merchantId: string;
  merchantSlug?: string;
  hasActiveTestEvents?: boolean;
  events: readonly Record<string, unknown>[];
}

const SNAPSHOT_TIMEOUT_MS = 10_000;
const MAX_SNAPSHOT_EVENTS = 100;

/**
 * Pushes a merchant's sanitized public quiz events snapshot to Cloudflare
 * (`/api/quiz/admin/events-snapshot`) so `GET /api/quiz/events` can be served
 * at the edge without hitting Vercel Functions or Supabase during the
 * waiting-room `startsAt` spike.
 */
export async function pushQuizEventsSnapshotToEdge(
  input: QuizEdgeEventsSnapshotInput,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {}
): Promise<{ pushed: boolean; reason?: string }> {
  const workerUrl = getQuizEdgeWorkerUrl();
  const coordinatorSecret = getQuizInternalCoordinatorSecret();
  if (!workerUrl || !coordinatorSecret) {
    return { pushed: false, reason: 'edge_worker_not_configured' };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const effectiveTimeout = Math.max(
    1,
    Math.min(SNAPSHOT_TIMEOUT_MS, options.timeoutMs ?? SNAPSHOT_TIMEOUT_MS)
  );
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), effectiveTimeout);
  try {
    const response = await fetchImpl(
      `${workerUrl}/api/quiz/admin/events-snapshot`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${coordinatorSecret}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          merchantId: input.merchantId,
          ...(input.merchantSlug ? { merchantSlug: input.merchantSlug } : {}),
          ...(input.hasActiveTestEvents ? { hasActiveTestEvents: true } : {}),
          events: input.events,
        }),
        signal: controller.signal,
      }
    );
    if (!response.ok) {
      logger.error({
        event: 'quiz_edge_events_snapshot_failed',
        merchantId: input.merchantId,
        message: 'Cloudflare events snapshot push returned non-OK',
        status: response.status,
      });
      return { pushed: false, reason: `http_${response.status}` };
    }
    return { pushed: true };
  } catch (error) {
    logger.error({
      error: error instanceof Error ? error.message : 'unknown',
      event: 'quiz_edge_events_snapshot_error',
      merchantId: input.merchantId,
      message: 'Cloudflare events snapshot push failed',
    });
    return { pushed: false, reason: 'network_error' };
  } finally {
    clearTimeout(timer);
  }
}

interface SnapshotQuizEventRow {
  id: string;
  title: string;
  mode: string;
  status: string;
  backend_mode?: string | null;
  starts_at: string | null;
  ends_at: string | null;
  live_window_seconds: number | null;
  max_attempts: number | null;
  maximum_play_seconds: number | null;
  question_count: number | null;
  results_published_at: string | null;
  rules_version: string | null;
  time_per_question_seconds: number | null;
  time_zone: string | null;
  settings: Record<string, unknown> | null;
}

function projectRowToPublicV2Event(
  row: SnapshotQuizEventRow,
  nowMs: number
): Record<string, unknown> | null {
  const settings =
    row.settings && typeof row.settings === 'object' ? row.settings : {};
  const str = (key: string): string | null => {
    const val = settings[key];
    return typeof val === 'string' && val.trim().length > 0 ? val.trim() : null;
  };
  const endsAtMs = row.ends_at ? Date.parse(row.ends_at) : Number.NaN;
  const effectiveStatus =
    Number.isFinite(endsAtMs) && endsAtMs <= nowMs && !row.results_published_at
      ? 'finalizing'
      : row.status;

  const candidate = {
    ...(row.backend_mode === 'edge_rooms' || row.backend_mode === 'postgres'
      ? { backendMode: row.backend_mode }
      : {}),
    contractVersion: 2,
    endsAt: row.ends_at,
    id: row.id,
    liveWindowSeconds: row.live_window_seconds,
    maxAttempts: row.max_attempts,
    maximumPlaySeconds: row.maximum_play_seconds,
    mode: row.mode,
    prizeName: str('prize_name'),
    prizeProduct: {
      condition: str('prize_product_condition'),
      id: str('prize_product_id'),
      imageUrl: str('prize_product_image_url'),
      name: str('prize_product_name'),
      variantId: str('prize_variant_id'),
    },
    questionCount: row.question_count,
    resultsPublishedAt: row.results_published_at,
    rulesVersion: row.rules_version,
    startsAt: row.starts_at,
    status: effectiveStatus,
    timePerQuestionSeconds: row.time_per_question_seconds,
    timeZone: row.time_zone,
    title: row.title,
  };

  const parsed = quizV2EventSchema.safeParse(candidate);
  return parsed.success ? (parsed.data as Record<string, unknown>) : null;
}

interface UntypedSnapshotQueryBuilder {
  eq(column: string, value: unknown): UntypedSnapshotQueryBuilder;
  in(column: string, values: readonly unknown[]): UntypedSnapshotQueryBuilder;
  order(
    column: string,
    options: { ascending: boolean }
  ): UntypedSnapshotQueryBuilder;
  limit(count: number): Promise<{ data: unknown[] | null; error: unknown }>;
  maybeSingle(): Promise<{ data: unknown; error: unknown }>;
}

interface UntypedSnapshotClient {
  from(table: string): {
    select(columns: string): UntypedSnapshotQueryBuilder;
  };
}

/**
 * Queries a merchant's public live v2 quiz events and pushes the sanitized
 * snapshot to Cloudflare Edge. Sets `hasActiveTestEvents: true` when the
 * merchant has active/scheduled invite-gated test quizzes so mobile falls back
 * to the authenticated origin listing for testers.
 */
export async function syncMerchantQuizEventsSnapshotToEdge(
  client: SupabaseClient<Database> | QuizSupabaseClient,
  merchantId: string,
  options: { fetchImpl?: typeof fetch; nowMs?: number; timeoutMs?: number } = {}
): Promise<{ pushed: boolean; reason?: string }> {
  if (!getQuizEdgeWorkerUrl() || !getQuizInternalCoordinatorSecret()) {
    return { pushed: false, reason: 'edge_worker_not_configured' };
  }

  const nowMs = options.nowMs ?? Date.now();
  const untyped = client as unknown as UntypedSnapshotClient;
  const [{ data: merchantRaw }, { data: rawEvents, error: eventsError }] =
    await Promise.all([
      untyped
        .from('merchants')
        .select('slug')
        .eq('id', merchantId)
        .maybeSingle(),
      untyped
        .from('quiz_events')
        .select(
          'id, title, mode, status, backend_mode, starts_at, ends_at, live_window_seconds, max_attempts, maximum_play_seconds, question_count, results_published_at, rules_version, time_per_question_seconds, time_zone, settings'
        )
        .eq('merchant_id', merchantId)
        .eq('contract_version', 2)
        .in('status', ['scheduled', 'active', 'completed'])
        .order('starts_at', { ascending: false })
        .limit(MAX_SNAPSHOT_EVENTS),
    ]);

  const merchant =
    merchantRaw && typeof merchantRaw === 'object'
      ? (merchantRaw as { slug?: unknown })
      : null;

  if (eventsError || !rawEvents) {
    return { pushed: false, reason: 'events_query_failed' };
  }

  const rows = rawEvents as unknown as SnapshotQuizEventRow[];
  const hasActiveTestEvents = rows.some(
    (row) =>
      row.mode === 'test' &&
      (row.status === 'scheduled' || row.status === 'active')
  );
  const publicEvents = rows
    .filter((row) => row.mode === 'live')
    .map((row) => projectRowToPublicV2Event(row, nowMs))
    .filter((evt): evt is Record<string, unknown> => evt !== null);

  return pushQuizEventsSnapshotToEdge(
    {
      merchantId,
      ...(typeof merchant?.slug === 'string' && merchant.slug.trim().length > 0
        ? { merchantSlug: merchant.slug }
        : {}),
      hasActiveTestEvents,
      events: publicEvents,
    },
    options
  );
}

const SNAPSHOT_SWEEP_PAGE_SIZE = 100;
let snapshotRefreshCursorOffset = 0;

/**
 * Periodically refreshes edge event snapshots for merchants with scheduled,
 * active, or recently completed v2 quiz events so the edge freshness window
 * stays warm through the waiting room and transitions cleanly after completion.
 * Paginates across all qualifying events with a resumable offset cursor and
 * honors an optional wall-clock `deadlineMs` so it never blocks the caller loop.
 */
export async function syncActiveEdgeQuizEventSnapshots(
  client: SupabaseClient<Database>,
  options: {
    fetchImpl?: typeof fetch;
    nowMs?: number;
    deadlineMs?: number;
  } = {}
): Promise<{ merchantsSynced: number }> {
  if (!getQuizEdgeWorkerUrl() || !getQuizInternalCoordinatorSecret()) {
    return { merchantsSynced: 0 };
  }

  const nowMs = options.nowMs ?? Date.now();
  const recentCutoffIso = new Date(nowMs - 15 * 60 * 1000).toISOString();
  const remainingBudgetMs = () =>
    options.deadlineMs !== undefined
      ? options.deadlineMs - Date.now()
      : Number.POSITIVE_INFINITY;

  const seenMerchants = new Set<string>();
  let merchantsSynced = 0;
  let offset = snapshotRefreshCursorOffset;
  let reachedEnd = false;

  while (remainingBudgetMs() > 0) {
    const { data: rawEvents, error } = await client
      .from('quiz_events')
      .select('merchant_id')
      .eq('contract_version', 2)
      .in('status', ['scheduled', 'active', 'completed'])
      .gte('ends_at', recentCutoffIso)
      .order('id', { ascending: true })
      .range(offset, offset + SNAPSHOT_SWEEP_PAGE_SIZE - 1);

    if (error || !rawEvents) {
      break;
    }
    if (rawEvents.length === 0) {
      reachedEnd = true;
      break;
    }

    const pageMerchants = Array.from(
      new Set(
        rawEvents
          .map((row) => row.merchant_id)
          .filter(
            (id): id is string =>
              typeof id === 'string' && id.length > 0 && !seenMerchants.has(id)
          )
      )
    );

    for (const merchantId of pageMerchants) {
      const budget = remainingBudgetMs();
      if (budget <= 0) break;
      seenMerchants.add(merchantId);
      const res = await syncMerchantQuizEventsSnapshotToEdge(
        client,
        merchantId,
        {
          fetchImpl: options.fetchImpl,
          nowMs,
          timeoutMs: budget,
        }
      );
      if (res.pushed) merchantsSynced += 1;
    }

    if (rawEvents.length < SNAPSHOT_SWEEP_PAGE_SIZE) {
      reachedEnd = true;
      break;
    }
    offset += SNAPSHOT_SWEEP_PAGE_SIZE;
  }

  snapshotRefreshCursorOffset = reachedEnd ? 0 : offset;
  return { merchantsSynced };
}
