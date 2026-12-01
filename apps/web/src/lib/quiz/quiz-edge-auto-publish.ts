import {
  buildShardResultRecords,
  CHUNK_SIZE,
  type FinalizedEdgeEventRow,
  getEdgeMaterializationStatus,
  loadTop100ForResume,
  type MaterializedResultRow,
  mapTop100Entries,
  postEdgeShardBatch,
  type QuizFinalizationClient,
  RETENTION_MS,
  resolveCustomerUserIds,
  type Top100Entry,
  type UntypedTableClient,
} from './quiz-edge-auto-publish-client';
import {
  getQuizEdgeWorkerUrl,
  getQuizInternalCoordinatorSecret,
} from './quiz-edge-config';

const EVENTS_PAGE_SIZE = 20;
const MAX_TRACKED_PUBLISHED_EVENTS = 200;
const FINALIZED_STATES = ['awarded', 'no_winner', 'test_published'] as const;

/**
 * L1 fast-path cache only. Authoritative progress and completion are persisted
 * in Cloudflare ResultShardDO (`GET /api/quiz/admin/materialize-shards?eventId=`)
 * so serverless cold starts and budgeted sweeps resume cleanly without repeating
 * already-published pages.
 */
const publishedEventIds = new Set<string>();
let eventScanCursorId: string | null = null;

export function resetPublishedEdgeEventsForTests(): void {
  publishedEventIds.clear();
  eventScanCursorId = null;
}

function trackPublishedEvent(eventId: string): void {
  if (publishedEventIds.size >= MAX_TRACKED_PUBLISHED_EVENTS) {
    const oldest = publishedEventIds.values().next().value;
    if (oldest) publishedEventIds.delete(oldest);
  }
  publishedEventIds.add(eventId);
}

async function publishEventResultsResumable(params: {
  client: QuizFinalizationClient;
  untyped: UntypedTableClient;
  event: FinalizedEdgeEventRow;
  startOffset: number;
  awardAttemptIds: Set<string>;
  workerUrl: string;
  coordinatorSecret: string;
  fetchImpl: typeof fetch;
  nowMs: number;
  remainingBudgetMs: () => number;
}): Promise<'completed' | 'paused' | 'failed'> {
  const { client, untyped, event, awardAttemptIds, workerUrl } = params;
  const { coordinatorSecret, fetchImpl, nowMs, remainingBudgetMs } = params;
  const parsedEndsAtMs = Date.parse(event.ends_at);
  const endsAtMs = Number.isFinite(parsedEndsAtMs) ? parsedEndsAtMs : nowMs;
  // Derive retention deterministically from the immutable event end timestamp
  // so resumed multi-sweep pages and final metadata share one exact deadline.
  const retentionExpiresAtMs = endsAtMs + RETENTION_MS;
  const totalQuestions = event.question_count ?? 10;

  let top100: Top100Entry[] = [];
  let participantCount = 0;

  // When resuming past page 0, load the first 100 rows + exact count once so
  // eventMeta stays authoritative for any newly touched shard.
  if (params.startOffset > 0) {
    const resumedTop = await loadTop100ForResume(client, untyped, event.id);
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

    if (offset === 0) {
      participantCount = typeof count === 'number' ? count : pageRows.length;
      top100 = mapTop100Entries(pageRows, userByCustomer);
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

    const records = buildShardResultRecords({
      event,
      rows: pageRows,
      userByCustomer,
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
 * Automatically publishes recently finalized `edge_rooms` quiz events to
 * Cloudflare ResultShardDO (`/api/quiz/admin/materialize-shards`) using
 * bounded, resumable paginated reads from `quiz_event_results_v2`.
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
  let cursorId = eventScanCursorId;
  let reachedEnd = false;

  while (remainingBudgetMs() > 0) {
    let query = untyped
      .from('quiz_events')
      .select('id, merchant_id, mode, status, ends_at, question_count')
      .eq('backend_mode', 'edge_rooms')
      .eq('status', 'completed')
      .in('finalization_state', FINALIZED_STATES)
      .gte('ends_at', cutoffIso)
      .order('id', { ascending: true });
    if (cursorId) {
      query = query.gt('id', cursorId);
    }

    const { data: rawEvents, error: eventsError } =
      await query.limit(EVENTS_PAGE_SIZE);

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
      if (publishedEventIds.has(event.id)) {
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

      const { data: awards, error: awardsError } = await client
        .from('quiz_awards')
        .select('attempt_id')
        .eq('event_id', event.id);
      if (awardsError) {
        eventsFailed += 1;
        cursorId = event.id;
        continue;
      }

      const awardAttemptIds = new Set(
        (awards ?? [])
          .map((row) => row.attempt_id)
          .filter((id): id is string => Boolean(id))
      );

      const outcome = await publishEventResultsResumable({
        client,
        untyped,
        event,
        startOffset: edgeStatus.nextOffset,
        awardAttemptIds,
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

  eventScanCursorId = reachedEnd ? null : cursorId;
  return { eventsPublished, eventsFailed };
}
