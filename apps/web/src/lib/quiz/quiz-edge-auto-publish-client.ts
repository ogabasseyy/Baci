import {
  buildEdgeEventMeta,
  buildShardResultRecords,
  type FinalizedEdgeEventRow,
  isFinalizedEventRegulatoryReady,
  loadTop100ForResume,
  type MaterializedResultRow,
  mapTop100Entries,
  type Top100Entry,
  type UntypedTableClient,
} from './quiz-edge-auto-publish-mapper';
import {
  CHUNK_SIZE,
  fetchMaterializedResultsPage,
  postEdgeShardBatch,
  type QuizFinalizationClient,
  RETENTION_MS,
  resolveCustomerUserIds,
} from './quiz-edge-auto-publish-queries';

export { RETENTION_MS } from './quiz-edge-auto-publish-queries';

import { revalidateAndRefreshBeforeActivation } from './quiz-edge-privacy-refresh';
import { pushEventPrivacyStateIfChanged } from './quiz-edge-sync-cursor';

const STATUS_CHECK_TIMEOUT_MS = 5_000;
const MIN_COMMIT_TIMEOUT_MS = 4_000;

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
  isFirstPage?: boolean;
  isFinalPage: boolean;
  nextOffset: number;
  retentionExpiresAtMs: number;
  publishedStatus: 'completed' | 'cancelled';
  suppressedAttemptIds: readonly string[];
  deletedCustomerIds: readonly string[];
  beforeActivate?: () => Promise<boolean>;
  fetchImpl: typeof fetch;
  remainingBudgetMs: () => number;
}): Promise<'completed' | 'continued' | 'paused' | 'failed'> {
  if (!params.isFinalPage && params.deletedCustomerIds.length > 0) {
    const ok = await pushEventPrivacyStateIfChanged({
      workerUrl: params.workerUrl,
      coordinatorSecret: params.coordinatorSecret,
      eventId: params.eventId,
      suppressedAttemptIds: [],
      deletedCustomerIds: params.deletedCustomerIds,
      mode: 'append',
      retentionExpiresAtMs: params.retentionExpiresAtMs,
      cacheKeySuffix: `stage_del:${params.nextOffset}`,
      fetchImpl: params.fetchImpl,
      timeoutMs: Math.max(1_000, params.remainingBudgetMs()),
    });
    if (!ok) return 'failed';
  }
  const singlePageCommit = Boolean(params.isFirstPage && params.isFinalPage);
  if (!singlePageCommit && (params.records.length > 0 || !params.isFinalPage)) {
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
      timeoutMs: Math.max(1_500, params.remainingBudgetMs()),
    });
    if (!staged) return 'failed';
  }
  if (!params.isFinalPage) {
    return params.remainingBudgetMs() <= 0 ? 'paused' : 'continued';
  }
  const commitBudget = params.remainingBudgetMs();
  if (commitBudget <= 0) return 'paused';
  const committed = await postEdgeShardBatch({
    workerUrl: params.workerUrl,
    coordinatorSecret: params.coordinatorSecret,
    eventId: params.eventId,
    payload: {
      eventMeta: params.eventMeta,
      records: singlePageCommit ? params.records : [],
      initializeEmptyShards: true,
      skipEmptyAttemptShards: singlePageCommit,
      publishMetadata: true,
      nextOffset: params.nextOffset,
      markComplete: true,
    },
    fetchImpl: params.fetchImpl,
    timeoutMs: Math.max(MIN_COMMIT_TIMEOUT_MS, commitBudget),
  });
  if (!committed) return 'failed';
  if (params.beforeActivate && !(await params.beforeActivate())) {
    return 'failed';
  }
  // Activate the shared coordinator commit marker only after all shards and
  // authoritative privacy revocations succeed.
  const activated = await pushEventPrivacyStateIfChanged({
    workerUrl: params.workerUrl,
    coordinatorSecret: params.coordinatorSecret,
    eventId: params.eventId,
    suppressedAttemptIds: params.suppressedAttemptIds,
    deletedCustomerIds: params.deletedCustomerIds,
    mode: 'append',
    retentionExpiresAtMs: params.retentionExpiresAtMs,
    publishedStatus: params.publishedStatus,
    publishedAtMs:
      typeof params.eventMeta.publishedAtMs === 'number'
        ? params.eventMeta.publishedAtMs
        : undefined,
    cacheKeySuffix: 'publish_gate',
    fetchImpl: params.fetchImpl,
    timeoutMs: Math.max(1_000, params.remainingBudgetMs()),
  });
  return activated ? 'completed' : 'failed';
}

export async function publishEventResultsResumable(params: {
  client: QuizFinalizationClient;
  untyped: UntypedTableClient;
  event: FinalizedEdgeEventRow;
  startOffset: number;
  awardAttemptIds: Set<string>;
  suppressedAttemptIds: Set<string>;
  workerUrl: string;
  coordinatorSecret: string;
  fetchImpl: typeof fetch;
  nowMs: number;
  remainingBudgetMs: () => number;
}): Promise<'completed' | 'paused' | 'failed'> {
  const { client, untyped, event, awardAttemptIds, suppressedAttemptIds } =
    params;
  const { workerUrl, coordinatorSecret, fetchImpl, nowMs, remainingBudgetMs } =
    params;
  const parsedEndsAtMs = Date.parse(event.ends_at);
  const endsAtMs = Number.isFinite(parsedEndsAtMs) ? parsedEndsAtMs : nowMs;
  const retentionExpiresAtMs = endsAtMs + RETENTION_MS;
  const totalQuestions = event.question_count ?? 10;

  let top100: Top100Entry[] = [];
  let participantCount = 0;

  if (params.startOffset > 0) {
    const resumed = await loadTop100ForResume(
      untyped,
      event.id,
      suppressedAttemptIds,
      (ids) => resolveCustomerUserIds(client, ids)
    );
    if (!resumed.ok) return 'failed';
    ({ top100, participantCount } = resumed);
  }

  let offset = params.startOffset;
  for (;;) {
    if (remainingBudgetMs() <= 0) return 'paused';
    const {
      data: rawPage,
      error: resultsError,
      count,
    } = await fetchMaterializedResultsPage(untyped, event.id, offset);
    if (resultsError || !rawPage) return 'failed';
    const pageRows = rawPage as MaterializedResultRow[];
    const customerMapRes = await resolveCustomerUserIds(
      client,
      pageRows.map((row) => row.customer_id)
    );
    if (!customerMapRes.ok) return 'failed';
    const { map: userByCustomer, deletedCustomerIds } = customerMapRes;

    if (offset === 0) {
      participantCount = typeof count === 'number' ? count : pageRows.length;
      top100 = mapTop100Entries(
        event.id,
        pageRows,
        userByCustomer,
        deletedCustomerIds,
        suppressedAttemptIds
      );
    }

    const isFinalPage = pageRows.length < CHUNK_SIZE;
    const nextOffset =
      pageRows.length > 0
        ? (pageRows[pageRows.length - 1]?.rank ?? offset)
        : offset;
    const targetPublishedStatus =
      event.status === 'completed' && isFinalizedEventRegulatoryReady(event)
        ? 'completed'
        : 'cancelled';
    const step = await stageAndCommitShardPage({
      workerUrl,
      coordinatorSecret,
      eventId: event.id,
      eventMeta: buildEdgeEventMeta({
        event,
        nowMs,
        endsAtMs,
        participantCount,
        top100,
        retentionExpiresAtMs,
      }),
      records: buildShardResultRecords({
        event,
        rows: pageRows,
        userByCustomer,
        deletedCustomerIds,
        suppressedAttemptIds,
        awardAttemptIds,
        totalQuestions,
        nowMs,
        retentionExpiresAtMs,
      }),
      isFirstPage: offset === 0,
      isFinalPage,
      nextOffset,
      retentionExpiresAtMs,
      publishedStatus: targetPublishedStatus,
      suppressedAttemptIds: Array.from(suppressedAttemptIds),
      deletedCustomerIds: Array.from(deletedCustomerIds),
      beforeActivate: () =>
        revalidateAndRefreshBeforeActivation({
          client,
          eventId: event.id,
          merchantId: event.merchant_id,
          retentionExpiresAtMs,
          targetPublishedStatus,
          workerUrl,
          coordinatorSecret,
          fetchImpl,
          remainingBudgetMs,
        }),
      fetchImpl,
      remainingBudgetMs,
    });
    if (step !== 'continued') return step;
    offset = nextOffset;
  }
}
