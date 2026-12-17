import {
  getEdgeMaterializationStatus,
  publishEventResultsResumable,
  RETENTION_MS,
} from './quiz-edge-auto-publish-client';
import {
  type FinalizedEdgeEventRow,
  formatFinalizedEventCursor,
  isFinalizedEventRegulatoryReady,
  type UntypedTableClient,
} from './quiz-edge-auto-publish-mapper';
import {
  FINALIZED_STATES,
  fetchFinalizedEdgeEventsPage,
  loadEventAttemptSets,
  type QuizFinalizationClient,
} from './quiz-edge-auto-publish-queries';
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

/**
 * Publishes finalized `edge_rooms` quiz events to ResultShardDO using bounded,
 * resumable paginated reads from `quiz_event_results_v2`.
 */
export async function syncFinalizedEdgeQuizShards(
  client: QuizFinalizationClient,
  options: {
    publicationSecret?: string;
    fetchImpl?: typeof fetch;
    nowMs?: number;
    deadlineMs?: number;
  } = {}
): Promise<{ eventsPublished: number; eventsFailed: number; pending?: true }> {
  const workerUrl = getQuizEdgeWorkerUrl();
  const coordinatorSecret =
    options.publicationSecret ?? getQuizInternalCoordinatorSecret();
  if (!workerUrl || !coordinatorSecret)
    return { eventsPublished: 0, eventsFailed: 0, pending: true };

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
  if (!cursorLoad.ok)
    return { eventsPublished: 0, eventsFailed: 0, pending: true };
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
      if (cursorId === null && cursorLoad.cursor === null) {
        return { eventsPublished, eventsFailed };
      }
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
      const nextCursor = formatFinalizedEventCursor(event);
      if (
        event.status === 'completed' &&
        event.finalization_state &&
        !FINALIZED_STATES.has(event.finalization_state)
      ) {
        cursorId = nextCursor;
        continue;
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
          cursorId = nextCursor;
          continue;
        }
        alreadyMaterialized = edgeStatus.materialized;
        startOffset = edgeStatus.nextOffset;
        if (alreadyMaterialized) trackPublishedEvent(event.id);
      }

      if (alreadyMaterialized) {
        const retentionStart = Date.parse(
          event.admission_settlement_version === 'v2_edge_manifest'
            ? (event.edge_persisted_close_at ?? event.ends_at)
            : event.ends_at
        );
        const eventRetentionMs =
          (Number.isFinite(retentionStart) ? retentionStart : nowMs) +
          RETENTION_MS;
        const parsedPublished = event.results_published_at
          ? Date.parse(event.results_published_at)
          : Number.NaN;
        const refreshed = await refreshMaterializedEventPrivacy({
          client,
          eventId: event.id,
          merchantId: event.merchant_id,
          manifestSettlement:
            event.admission_settlement_version === 'v2_edge_manifest',
          retentionExpiresAtMs: eventRetentionMs,
          publishedStatus:
            event.status === 'completed' &&
            isFinalizedEventRegulatoryReady(event)
              ? 'completed'
              : 'cancelled',
          publishedAtMs: Number.isFinite(parsedPublished)
            ? parsedPublished
            : undefined,
          workerUrl,
          coordinatorSecret,
          fetchImpl,
          remainingBudgetMs,
        });
        if (!refreshed) {
          eventsFailed += 1;
          paused = true;
          break;
        }
        cursorId = nextCursor;
        continue;
      }
      // Archive settlement owns the shard writes even after Postgres has committed the award.
      if (
        event.status === 'cancelled' ||
        event.admission_settlement_version === 'v2_edge_manifest'
      ) {
        cursorId = nextCursor;
        continue;
      }

      const attemptSets = await loadEventAttemptSets(client, event.id);
      if (!attemptSets.ok) {
        eventsFailed += 1;
        paused = true;
        break;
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
        paused = true;
        break;
      }
      cursorId = nextCursor;
    }

    if (paused) break;
    if (events.length < EVENTS_PAGE_SIZE) {
      reachedEnd = true;
      break;
    }
  }

  const saved = await saveDurableCursor({
    workerUrl,
    coordinatorSecret,
    key: 'auto_publish',
    cursor: reachedEnd ? null : cursorId,
    fetchImpl,
    timeoutMs: remainingBudgetMs(),
  });
  return {
    eventsPublished,
    eventsFailed,
    ...((!reachedEnd || eventsFailed > 0 || !saved) && { pending: true }),
  };
}
