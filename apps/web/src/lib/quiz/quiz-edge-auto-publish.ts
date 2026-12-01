import {
  CHUNK_SIZE,
  fetchFinalizedEdgeEventsPage,
  fetchMaterializedResultsPage,
  getEdgeMaterializationStatus,
  loadEventAttemptSets,
  type QuizFinalizationClient,
  RETENTION_MS,
  resolveCustomerUserIds,
  stageAndCommitShardPage,
} from './quiz-edge-auto-publish-client';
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
  getQuizEdgeWorkerUrl,
  getQuizInternalCoordinatorSecret,
} from './quiz-edge-config';
import { refreshMaterializedEventPrivacy } from './quiz-edge-privacy-refresh';
import {
  isTrackedPublishedEvent,
  loadDurableCursor,
  resetPublishedEdgeEventsState,
  saveDurableCursor,
  trackPublishedEvent,
} from './quiz-edge-sync-cursor';

const EVENTS_PAGE_SIZE = 20;

export function resetPublishedEdgeEventsForTests(): void {
  resetPublishedEdgeEventsState();
}

async function publishEventResultsResumable(params: {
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
    const nextOffset = offset + pageRows.length;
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
      isFinalPage,
      nextOffset,
      retentionExpiresAtMs,
      publishedStatus: isFinalizedEventRegulatoryReady(event)
        ? 'completed'
        : 'cancelled',
      fetchImpl,
      remainingBudgetMs,
    });
    if (step !== 'continued') return step;
    offset = nextOffset;
  }
}

/**
 * Publishes finalized `edge_rooms` quiz events to ResultShardDO using bounded,
 * resumable paginated reads from `quiz_event_results_v2`.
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
  if (!workerUrl || !coordinatorSecret)
    return { eventsPublished: 0, eventsFailed: 0 };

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
  const cursorLoad = await loadDurableCursor({
    workerUrl,
    coordinatorSecret,
    key: 'auto_publish',
    fetchImpl,
    timeoutMs: remainingBudgetMs(),
  });
  if (!cursorLoad.ok) return { eventsPublished: 0, eventsFailed: 0 };
  let cursorId = cursorLoad.cursor;
  let reachedEnd = false;

  while (remainingBudgetMs() > 0) {
    const { data: rawEvents, error: eventsError } =
      await fetchFinalizedEdgeEventsPage(
        untyped,
        cutoffIso,
        cursorId,
        EVENTS_PAGE_SIZE
      );

    if (eventsError || !rawEvents) break;
    if (rawEvents.length === 0) {
      reachedEnd = true;
      break;
    }
    const events = rawEvents as FinalizedEdgeEventRow[];

    let paused = false;
    for (const event of events) {
      if (remainingBudgetMs() <= 0) {
        paused = true;
        break;
      }
      let alreadyMaterialized = isTrackedPublishedEvent(event.id);
      let startOffset = 0;
      if (!alreadyMaterialized) {
        const edgeStatus = await getEdgeMaterializationStatus({
          workerUrl,
          coordinatorSecret,
          eventId: event.id,
          fetchImpl,
          timeoutMs: remainingBudgetMs(),
        });
        if (!edgeStatus.ok) {
          eventsFailed += 1;
          cursorId = event.id;
          continue;
        }
        alreadyMaterialized = edgeStatus.materialized;
        startOffset = edgeStatus.nextOffset;
        if (alreadyMaterialized) trackPublishedEvent(event.id);
      }

      if (alreadyMaterialized) {
        const parsedEnd = Date.parse(event.ends_at);
        const eventRetentionMs =
          (Number.isFinite(parsedEnd) ? parsedEnd : nowMs) + RETENTION_MS;
        await refreshMaterializedEventPrivacy({
          client,
          eventId: event.id,
          merchantId: event.merchant_id,
          retentionExpiresAtMs: eventRetentionMs,
          publishedStatus: isFinalizedEventRegulatoryReady(event)
            ? 'completed'
            : 'cancelled',
          workerUrl,
          coordinatorSecret,
          fetchImpl,
          remainingBudgetMs,
        });
        cursorId = event.id;
        continue;
      }

      const attemptSets = await loadEventAttemptSets(client, event.id);
      if (!attemptSets.ok) {
        eventsFailed += 1;
        cursorId = event.id;
        continue;
      }

      const outcome = await publishEventResultsResumable({
        client,
        untyped,
        event,
        startOffset,
        awardAttemptIds: attemptSets.awardAttemptIds,
        suppressedAttemptIds: attemptSets.suppressedAttemptIds,
        workerUrl,
        coordinatorSecret,
        fetchImpl,
        nowMs,
        remainingBudgetMs,
      });

      if (outcome === 'completed') {
        trackPublishedEvent(event.id);
        eventsPublished += 1;
      } else if (outcome === 'paused') {
        paused = true;
        break;
      } else {
        eventsFailed += 1;
      }
      cursorId = event.id;
    }

    if (paused) break;
    if (events.length < EVENTS_PAGE_SIZE) {
      reachedEnd = true;
      break;
    }
  }

  await saveDurableCursor({
    workerUrl,
    coordinatorSecret,
    key: 'auto_publish',
    cursor: reachedEnd ? null : cursorId,
    fetchImpl,
    timeoutMs: remainingBudgetMs(),
  });
  return { eventsPublished, eventsFailed };
}
