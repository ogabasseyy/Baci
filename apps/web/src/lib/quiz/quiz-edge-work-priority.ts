import { queryRecentQuizEventsForEdge } from './query-recent-quiz-events-for-edge';
import type { UntypedTableClient } from './quiz-edge-auto-publish-mapper';
import {
  fetchFinalizedEdgeEventsPage,
  type QuizFinalizationClient,
  RETENTION_MS,
} from './quiz-edge-auto-publish-queries';

const START_BUFFER_MS = 2 * 60_000;

async function hasEventRows(
  read: () => PromiseLike<{ data: unknown[] | null; error: unknown }>
) {
  try {
    const { data, error } = await read();
    return error || !Array.isArray(data) ? null : data.length > 0;
  } catch {
    return null;
  }
}

export async function readQuizEdgeWorkPriority(
  client: QuizFinalizationClient,
  nowMs: number
): Promise<'idle' | 'quiet' | 'retained' | 'active'> {
  const signal = AbortSignal.timeout(1_000);
  const [scheduled, retained] = await Promise.all([
    hasEventRows(() =>
      queryRecentQuizEventsForEdge(client, nowMs).abortSignal(signal).limit(1)
    ),
    hasEventRows(() =>
      fetchFinalizedEdgeEventsPage(
        client as unknown as UntypedTableClient,
        new Date(nowMs - RETENTION_MS).toISOString(),
        null,
        1,
        signal
      )
    ),
  ]);
  if (scheduled === null || retained === null) return 'active';
  if (!scheduled) return retained ? 'retained' : 'idle';

  const active = await hasEventRows(() =>
    queryRecentQuizEventsForEdge(client, nowMs, nowMs + START_BUFFER_MS)
      .abortSignal(AbortSignal.timeout(1_000))
      .limit(1)
  );
  if (active !== false) return 'active';
  return retained ? 'retained' : 'quiet';
}
