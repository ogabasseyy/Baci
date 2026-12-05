import type { SupabaseClient } from '@supabase/supabase-js';
import type { QuizSupabaseClient } from '@/app/api/merchant/quiz/generate/quiz-generate-helpers';
import type { Database } from '@/types/supabase';
import { pushQuizEventsSnapshotToEdge } from './push-quiz-events-snapshot';
import { queryRecentQuizEventsForEdge } from './query-recent-quiz-events-for-edge';
import {
  formatFinalizedEventCursor,
  parseFinalizedEventCursor,
} from './quiz-edge-auto-publish-mapper';
import {
  getQuizEdgeWorkerUrl,
  getQuizInternalCoordinatorSecret,
} from './quiz-edge-config';
import {
  projectRowToPublicV2Event,
  type SnapshotQuizEventRow,
} from './quiz-edge-events-snapshot-projection';
import { refreshMaterializedEventPrivacy } from './quiz-edge-privacy-refresh';
import {
  pushScheduledQuizSnapshot,
  type QuizSnapshotCache,
} from './quiz-edge-snapshot-refresh';
import { loadDurableCursor, saveDurableCursor } from './quiz-edge-sync-cursor';

export {
  pushQuizEventsSnapshotToEdge,
  type QuizEdgeEventsSnapshotInput,
} from './push-quiz-events-snapshot';

const MAX_SNAPSHOT_EVENTS = 200;
const SNAPSHOT_SWEEP_PAGE_SIZE = 100;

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
  options: {
    fetchImpl?: typeof fetch;
    nowMs?: number;
    timeoutMs?: number;
    snapshotCache?: QuizSnapshotCache;
  } = {}
): Promise<{ pushed: boolean; reason?: string }> {
  const workerUrl = getQuizEdgeWorkerUrl();
  if (!workerUrl || !getQuizInternalCoordinatorSecret()) {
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
        'id, title, mode, status, backend_mode, edge_admission_enabled, compliance_verified, regulatory_basis, regulatory_jurisdiction, regulatory_evidence_ref, starts_at, ends_at, live_window_seconds, max_attempts, maximum_play_seconds, question_count, results_published_at, rules_version, time_per_question_seconds, time_zone, settings'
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

  const snapshot = {
    merchantId,
    ...(typeof merchant?.slug === 'string' && merchant.slug.trim().length > 0
      ? { merchantSlug: merchant.slug }
      : {}),
    hasActiveTestEvents,
    sourceUpdatedAtMs: nowMs,
    events: publicEvents,
  };
  return options.snapshotCache
    ? pushScheduledQuizSnapshot(
        workerUrl,
        snapshot,
        options.snapshotCache,
        options
      )
    : pushQuizEventsSnapshotToEdge(snapshot, options);
}

export async function syncActiveEdgeQuizEventSnapshots(
  client: SupabaseClient<Database>,
  options: {
    fetchImpl?: typeof fetch;
    nowMs?: number;
    deadlineMs?: number;
    snapshotCache?: QuizSnapshotCache;
  } = {}
): Promise<{ merchantsSynced: number; pending?: true }> {
  const workerUrl = getQuizEdgeWorkerUrl();
  const coordinatorSecret = getQuizInternalCoordinatorSecret();
  if (!workerUrl || !coordinatorSecret) {
    return { merchantsSynced: 0, pending: true };
  }

  const nowMs = options.nowMs ?? Date.now();
  const fetchImpl = options.fetchImpl ?? fetch;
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
    return { merchantsSynced: 0, pending: true };
  }
  let cursorId = cursorLoad.cursor;
  let reachedEnd = false;
  let snapshotPending = false;

  while (remainingBudgetMs() > 0) {
    let query = queryRecentQuizEventsForEdge(client, nowMs)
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
      if (cursorId === null && cursorLoad.cursor === null) {
        return { merchantsSynced };
      }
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
            snapshotCache: options.snapshotCache,
          }
        );
        // A mirror failure or superseded revision can follow a coordinator
        // write. Continue privacy work and retry publication on the next scan.
        const needsRetry =
          res.reason === 'mirror_pending' ||
          res.reason === 'revision_unconfirmed';
        if (!res.pushed && !needsRetry && res.reason !== 'unchanged') {
          budgetExhausted = true;
          break;
        }
        if (res.pushed) merchantsSynced += 1;
        if (needsRetry) snapshotPending = true;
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

  const saved = await saveDurableCursor({
    workerUrl,
    coordinatorSecret,
    key: 'events_snapshot',
    cursor: reachedEnd ? null : cursorId,
    fetchImpl,
    timeoutMs: remainingBudgetMs(),
  });
  return {
    merchantsSynced,
    ...((!reachedEnd || snapshotPending || !saved) && { pending: true }),
  };
}
