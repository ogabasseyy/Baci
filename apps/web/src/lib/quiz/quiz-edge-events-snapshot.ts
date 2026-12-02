import type { SupabaseClient } from '@supabase/supabase-js';
import type { QuizSupabaseClient } from '@/app/api/merchant/quiz/generate/quiz-generate-helpers';
import { logger } from '@/lib/logger';
import type { Database } from '@/types/supabase';
import {
  formatFinalizedEventCursor,
  parseFinalizedEventCursor,
} from './quiz-edge-auto-publish-mapper';
import {
  getQuizEdgeWorkerUrl,
  getQuizInternalCoordinatorSecret,
} from './quiz-edge-config';
import {
  extractSnapshotEventEdgeMeta,
  projectRowToPublicV2Event,
  readSnapshotGuardPolicy,
  type SnapshotEventEdgeMeta,
  type SnapshotGuardPolicy,
  type SnapshotQuizEventRow,
} from './quiz-edge-events-snapshot-projection';
import { refreshMaterializedEventPrivacy } from './quiz-edge-privacy-refresh';
import { loadDurableCursor, saveDurableCursor } from './quiz-edge-sync-cursor';

export interface QuizEdgeEventsSnapshotInput {
  merchantId: string;
  merchantSlug?: string;
  hasActiveTestEvents?: boolean;
  sourceUpdatedAtMs?: number;
  eventEdgeMeta?: Record<string, SnapshotEventEdgeMeta>;
  guardPolicy?: SnapshotGuardPolicy;
  events: readonly Record<string, unknown>[];
}

const SNAPSHOT_TIMEOUT_MS = 10_000;
const MAX_SNAPSHOT_EVENTS = 200;
const SNAPSHOT_SWEEP_PAGE_SIZE = 100;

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
          ...(input.sourceUpdatedAtMs !== undefined
            ? { sourceUpdatedAtMs: input.sourceUpdatedAtMs }
            : {}),
          ...(input.eventEdgeMeta
            ? { eventEdgeMeta: input.eventEdgeMeta }
            : {}),
          ...(input.guardPolicy ? { guardPolicy: input.guardPolicy } : {}),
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

interface UntypedSnapshotQueryBuilder {
  eq(column: string, value: unknown): UntypedSnapshotQueryBuilder;
  in(column: string, values: readonly unknown[]): UntypedSnapshotQueryBuilder;
  order(col: string, opts: { ascending: boolean }): UntypedSnapshotQueryBuilder;
  limit(count: number): Promise<{ data: unknown[] | null; error: unknown }>;
  maybeSingle(): Promise<{ data: unknown; error: unknown }>;
}

interface UntypedSnapshotClient {
  from(table: string): {
    select(columns: string): UntypedSnapshotQueryBuilder;
  };
}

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
  const [
    { data: merchantRaw, error: merchantError },
    { data: rawEvents, error: eventsError },
  ] = await Promise.all([
    untyped.from('merchants').select('slug').eq('id', merchantId).maybeSingle(),
    untyped
      .from('quiz_events')
      .select(
        'id, title, mode, status, backend_mode, expected_room_count, compliance_verified, regulatory_basis, regulatory_jurisdiction, regulatory_evidence_ref, starts_at, ends_at, live_window_seconds, max_attempts, maximum_play_seconds, question_count, results_published_at, rules_version, time_per_question_seconds, time_zone, settings'
      )
      .eq('merchant_id', merchantId)
      .eq('contract_version', 2)
      .in('status', ['scheduled', 'active', 'completed'])
      .order('starts_at', { ascending: false })
      .limit(MAX_SNAPSHOT_EVENTS + 1),
  ]);

  if (merchantError) return { pushed: false, reason: 'merchant_query_failed' };
  if (eventsError || !rawEvents)
    return { pushed: false, reason: 'events_query_failed' };
  const merchant =
    merchantRaw && typeof merchantRaw === 'object'
      ? (merchantRaw as { slug?: unknown })
      : null;
  const allRows = rawEvents as unknown as SnapshotQuizEventRow[];
  const isTruncated = allRows.length > MAX_SNAPSHOT_EVENTS;
  const rows = isTruncated ? allRows.slice(0, MAX_SNAPSHOT_EVENTS) : allRows;
  const hasActiveTestEvents =
    isTruncated ||
    rows.some(
      (row) =>
        row.mode === 'test' &&
        (row.status === 'scheduled' || row.status === 'active')
    );
  const publicEvents = rows
    .map((row) => projectRowToPublicV2Event(row, nowMs))
    .filter((evt): evt is Record<string, unknown> => evt !== null);
  const eventEdgeMeta: Record<string, SnapshotEventEdgeMeta> = {};
  for (const row of rows) {
    const meta = extractSnapshotEventEdgeMeta(row);
    if (meta) eventEdgeMeta[row.id] = meta;
  }

  return pushQuizEventsSnapshotToEdge(
    {
      merchantId,
      ...(typeof merchant?.slug === 'string' && merchant.slug.trim().length > 0
        ? { merchantSlug: merchant.slug }
        : {}),
      hasActiveTestEvents,
      sourceUpdatedAtMs: nowMs,
      eventEdgeMeta,
      guardPolicy: readSnapshotGuardPolicy(),
      events: publicEvents,
    },
    options
  );
}

export async function syncActiveEdgeQuizEventSnapshots(
  client: SupabaseClient<Database>,
  options: {
    fetchImpl?: typeof fetch;
    nowMs?: number;
    deadlineMs?: number;
  } = {}
): Promise<{ merchantsSynced: number }> {
  const workerUrl = getQuizEdgeWorkerUrl();
  const coordinatorSecret = getQuizInternalCoordinatorSecret();
  if (!workerUrl || !coordinatorSecret) {
    return { merchantsSynced: 0 };
  }

  const nowMs = options.nowMs ?? Date.now();
  const fetchImpl = options.fetchImpl ?? fetch;
  const recentCutoffIso = new Date(nowMs - 15 * 60 * 1000).toISOString();
  const remainingBudgetMs = () =>
    options.deadlineMs !== undefined
      ? options.deadlineMs - Date.now()
      : Number.POSITIVE_INFINITY;

  const seenMerchants = new Set<string>();
  let merchantsSynced = 0;
  const cursorLoad = await loadDurableCursor({
    workerUrl,
    coordinatorSecret,
    key: 'events_snapshot',
    fetchImpl,
    timeoutMs: remainingBudgetMs(),
  });
  if (!cursorLoad.ok) {
    return { merchantsSynced: 0 };
  }
  let cursorId = cursorLoad.cursor;
  let reachedEnd = false;

  while (remainingBudgetMs() > 0) {
    let query = client
      .from('quiz_events')
      .select('id, merchant_id, status, updated_at, ends_at')
      .eq('contract_version', 2)
      .in('status', ['scheduled', 'active', 'completed', 'cancelled'])
      .gte('ends_at', recentCutoffIso)
      .order('updated_at', { ascending: true })
      .order('id', { ascending: true });
    const parsedCursor = parseFinalizedEventCursor(cursorId);
    if (parsedCursor) {
      query = query.or(
        `updated_at.gt.${parsedCursor.updatedAt},and(updated_at.eq.${parsedCursor.updatedAt},id.gt.${parsedCursor.id})`
      );
    }

    const { data: rawEvents, error } = await query.limit(
      SNAPSHOT_SWEEP_PAGE_SIZE
    );
    if (error || !rawEvents) break;
    if (rawEvents.length === 0) {
      reachedEnd = true;
      break;
    }

    let budgetExhausted = false;
    for (const row of rawEvents) {
      if (remainingBudgetMs() <= 0) {
        budgetExhausted = true;
        break;
      }
      const merchantId = row.merchant_id;
      const hasMerchant =
        typeof merchantId === 'string' && merchantId.length > 0;
      if (hasMerchant && !seenMerchants.has(merchantId)) {
        seenMerchants.add(merchantId);
        const res = await syncMerchantQuizEventsSnapshotToEdge(
          client,
          merchantId,
          {
            fetchImpl: options.fetchImpl,
            nowMs,
            timeoutMs: remainingBudgetMs(),
          }
        );
        if (!res.pushed) {
          budgetExhausted = true;
          break;
        }
        merchantsSynced += 1;
      }
      if (
        hasMerchant &&
        (row.status === 'scheduled' || row.status === 'active')
      ) {
        const endsAtMs = row.ends_at ? Date.parse(row.ends_at) : Number.NaN;
        const privacyOk = await refreshMaterializedEventPrivacy({
          client: client as never,
          eventId: row.id,
          merchantId,
          retentionExpiresAtMs:
            (Number.isFinite(endsAtMs) ? endsAtMs : nowMs) + 86_400_000,
          workerUrl,
          coordinatorSecret,
          fetchImpl,
          remainingBudgetMs,
        });
        if (!privacyOk) {
          budgetExhausted = true;
          break;
        }
      }
      cursorId = formatFinalizedEventCursor(row);
    }

    if (budgetExhausted) break;
    if (rawEvents.length < SNAPSHOT_SWEEP_PAGE_SIZE) {
      reachedEnd = true;
      break;
    }
  }

  await saveDurableCursor({
    workerUrl,
    coordinatorSecret,
    key: 'events_snapshot',
    cursor: reachedEnd ? null : cursorId,
    fetchImpl,
    timeoutMs: remainingBudgetMs(),
  });
  return { merchantsSynced };
}
