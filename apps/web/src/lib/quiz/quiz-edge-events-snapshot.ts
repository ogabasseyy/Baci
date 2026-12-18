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
const SNAPSHOT_ATTEMPT_BUDGET_MS = 1_000;
// No separator used by legacy cursors. A rolling older publisher can restart
// its sweep without feeding an encoded timestamp or ID to PostgREST.
const SNAPSHOT_RETRY_PREFIX = 'retry:';

interface UntypedSnapshotQueryBuilder {
  abortSignal(signal: AbortSignal): UntypedSnapshotQueryBuilder;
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
    publicationSecret?: string;
    fetchImpl?: typeof fetch;
    nowMs?: number;
    timeoutMs?: number;
    snapshotCache?: QuizSnapshotCache;
  } = {}
): Promise<{ pushed: boolean; reason?: string }> {
  const workerUrl = getQuizEdgeWorkerUrl();
  if (
    !workerUrl ||
    !(options.publicationSecret ?? getQuizInternalCoordinatorSecret())
  ) {
    return { pushed: false, reason: 'edge_worker_not_configured' };
  }

  const nowMs = options.nowMs ?? Date.now();
  const budget = options.timeoutMs ?? Number.POSITIVE_INFINITY;
  const startedAt = performance.now();
  const signal = Number.isFinite(budget)
    ? AbortSignal.timeout(Math.max(1, Math.ceil(budget)))
    : undefined;
  const bound = (query: UntypedSnapshotQueryBuilder) =>
    signal ? query.abortSignal(signal) : query;
  const untyped = client as unknown as UntypedSnapshotClient;
  const [
    { data: merchantRaw, error: merchantError },
    { data: rawEvents, error: eventsError },
  ] = await Promise.all([
    bound(
      untyped.from('merchants').select('slug').eq('id', merchantId)
    ).maybeSingle(),
    bound(
      untyped
        .from('quiz_events')
        .select(
          'id, title, mode, status, backend_mode, edge_admission_enabled, compliance_verified, regulatory_basis, regulatory_jurisdiction, regulatory_evidence_ref, starts_at, ends_at, live_window_seconds, max_attempts, maximum_play_seconds, question_count, results_published_at, rules_version, time_per_question_seconds, time_zone, settings'
        )
        .eq('merchant_id', merchantId)
        .eq('contract_version', 2)
        .in('status', ['scheduled', 'active', 'completed'])
        .order('starts_at', { ascending: false })
    ).limit(MAX_SNAPSHOT_EVENTS + 1),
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
  const timeoutMs = budget - (performance.now() - startedAt);
  if (timeoutMs <= 0) return { pushed: false, reason: 'snapshot_timeout' };
  const pushOptions = {
    publicationSecret: options.publicationSecret,
    fetchImpl: options.fetchImpl,
    timeoutMs,
  };
  return options.snapshotCache
    ? pushScheduledQuizSnapshot(
        workerUrl,
        snapshot,
        options.snapshotCache,
        pushOptions
      )
    : pushQuizEventsSnapshotToEdge(snapshot, pushOptions);
}

export async function syncActiveEdgeQuizEventSnapshots(
  client: SupabaseClient<Database>,
  options: {
    publicationSecret?: string;
    fetchImpl?: typeof fetch;
    nowMs?: number;
    deadlineMs?: number;
    snapshotCache?: QuizSnapshotCache;
  } = {}
): Promise<{ merchantsSynced: number; pending?: true }> {
  const workerUrl = getQuizEdgeWorkerUrl();
  const coordinatorSecret =
    options.publicationSecret ?? getQuizInternalCoordinatorSecret();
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
  const retry = cursorLoad.cursor?.startsWith(SNAPSHOT_RETRY_PREFIX) ?? false;
  let cursorId = retry
    ? Buffer.from(
        cursorLoad.cursor?.slice(SNAPSHOT_RETRY_PREFIX.length) ?? '',
        'base64url'
      ).toString('utf8') || null
    : cursorLoad.cursor;
  let reachedEnd = false;
  // A restart at the root must attempt a full new scan to clear the retry.
  let snapshotPending = retry && cursorId !== null;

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
            publicationSecret: options.publicationSecret,
            fetchImpl: options.fetchImpl,
            nowMs,
            timeoutMs: Math.min(
              SNAPSHOT_ATTEMPT_BUDGET_MS,
              remainingBudgetMs()
            ),
            snapshotCache: options.snapshotCache,
          }
        );
        // Schedule publication can fail independently of privacy. Advance
        // through the page and carry the publication retry into the next scan.
        snapshotPending ||= !res.pushed && res.reason !== 'unchanged';
        if (res.pushed) merchantsSynced += 1;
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

  const nextCursor = reachedEnd ? null : cursorId;
  const saved = await saveDurableCursor({
    workerUrl,
    coordinatorSecret,
    key: 'events_snapshot',
    cursor: snapshotPending
      ? `${SNAPSHOT_RETRY_PREFIX}${nextCursor ? Buffer.from(nextCursor).toString('base64url') : ''}`
      : nextCursor,
    fetchImpl,
    timeoutMs: remainingBudgetMs(),
  });
  return {
    merchantsSynced,
    ...((!reachedEnd || snapshotPending || !saved) && { pending: true }),
  };
}
