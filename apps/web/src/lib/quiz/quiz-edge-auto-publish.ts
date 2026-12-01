import {
  CHUNK_SIZE,
  fetchFinalizedEdgeEventsPage,
  getEdgeMaterializationStatus,
  loadEventAttemptSets,
  loadTop100ForResume,
  postEdgeShardBatch,
  type QuizFinalizationClient,
  RETENTION_MS,
  resolveCustomerUserIds,
  type UntypedTableClient,
} from './quiz-edge-auto-publish-client';
import {
  buildEdgeEventMeta,
  buildShardResultRecords,
  type FinalizedEdgeEventRow,
  type MaterializedResultRow,
  mapTop100Entries,
  type Top100Entry,
} from './quiz-edge-auto-publish-mapper';
import {
  getQuizEdgeWorkerUrl,
  getQuizInternalCoordinatorSecret,
} from './quiz-edge-config';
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

  // When resuming past page 0, load the first 100 rows + exact count once so
  // eventMeta stays authoritative for any newly touched shard.
  if (params.startOffset > 0) {
    const resumedTop = await loadTop100ForResume(
      client,
      untyped,
      event.id,
      suppressedAttemptIds
    );
    if (!resumedTop.ok) return 'failed';
    top100 = resumedTop.top100;
    participantCount = resumedTop.participantCount;
  }

  let offset = params.startOffset;
  for (;;) {
    const budget = remainingBudgetMs();
    if (budget <= 0) return 'paused';

    const {
      data: rawPage,
      error: resultsError,
      count,
    } = await untyped
      .from('quiz_event_results_v2')
      .select(
        'attempt_id, customer_id, leaderboard_username, rank, score, attempt_status, submitted_at, total_time_seconds',
        offset === 0 ? { count: 'exact' } : undefined
      )
      .eq('event_id', event.id)
      .order('rank', { ascending: true })
      .range(offset, offset + CHUNK_SIZE - 1);

    if (resultsError || !rawPage) return 'failed';
    const pageRows = rawPage as MaterializedResultRow[];

    const customerMapRes = await resolveCustomerUserIds(
      client,
      pageRows.map((row) => row.customer_id)
    );
    if (!customerMapRes.ok) return 'failed';
    const userByCustomer = customerMapRes.map;
    const deletedCustomerIds = customerMapRes.deletedCustomerIds;

    if (offset === 0) {
      participantCount = typeof count === 'number' ? count : pageRows.length;
      top100 = mapTop100Entries(
        pageRows,
        userByCustomer,
        deletedCustomerIds,
        suppressedAttemptIds
      );
    }

    const eventMeta = buildEdgeEventMeta({
      event,
      nowMs,
      endsAtMs,
      participantCount,
      top100,
      retentionExpiresAtMs,
    });

    const records = buildShardResultRecords({
      event,
      rows: pageRows,
      userByCustomer,
      deletedCustomerIds,
      suppressedAttemptIds,
      awardAttemptIds,
      totalQuestions,
      nowMs,
      retentionExpiresAtMs,
    });

    const isFinalPage = pageRows.length < CHUNK_SIZE;
    const nextOffset = offset + pageRows.length;
    const postBudget = remainingBudgetMs();
    if (postBudget <= 0) return 'paused';

    const ok = await postEdgeShardBatch({
      workerUrl,
      coordinatorSecret,
      eventId: event.id,
      payload: {
        eventMeta,
        records,
        initializeEmptyShards: isFinalPage,
        publishMetadata: isFinalPage,
        nextOffset,
        markComplete: isFinalPage,
      },
      fetchImpl,
      timeoutMs: postBudget,
    });
    if (!ok) return 'failed';
    if (isFinalPage) return 'completed';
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
  let cursorId = await loadDurableCursor({
    workerUrl,
    coordinatorSecret,
    key: 'auto_publish',
    fetchImpl,
    timeoutMs: remainingBudgetMs(),
  });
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
      if (isTrackedPublishedEvent(event.id)) {
        cursorId = event.id;
        continue;
      }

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
      if (edgeStatus.materialized) {
        trackPublishedEvent(event.id);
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
        startOffset: edgeStatus.nextOffset,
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
        cursorId = event.id;
      } else if (outcome === 'paused') {
        paused = true;
        break;
      } else {
        eventsFailed += 1;
        cursorId = event.id;
      }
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
