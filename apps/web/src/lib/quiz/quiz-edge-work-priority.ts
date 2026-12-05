import { queryRecentQuizEventsForEdge } from './query-recent-quiz-events-for-edge';
import type { UntypedTableClient } from './quiz-edge-auto-publish-mapper';
import {
  fetchFinalizedEdgeEventsPage,
  type QuizFinalizationClient,
  RETENTION_MS,
} from './quiz-edge-auto-publish-queries';

export async function readQuizEdgeWorkPriority(
  client: QuizFinalizationClient,
  nowMs: number
): Promise<'idle' | 'retained' | 'recent'> {
  const signal = AbortSignal.timeout(1_000);
  const [recent, retained] = await Promise.allSettled([
    queryRecentQuizEventsForEdge(client, nowMs).abortSignal(signal).limit(1),
    fetchFinalizedEdgeEventsPage(
      client as unknown as UntypedTableClient,
      new Date(nowMs - RETENTION_MS).toISOString(),
      null,
      1,
      signal
    ),
  ]);
  if (
    recent.status !== 'fulfilled' ||
    recent.value.error ||
    !Array.isArray(recent.value.data) ||
    recent.value.data.length > 0 ||
    retained.status !== 'fulfilled' ||
    retained.value.error ||
    !Array.isArray(retained.value.data)
  )
    return 'recent';
  return retained.value.data.length > 0 ? 'retained' : 'idle';
}
