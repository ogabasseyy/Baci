import { queryRecentQuizEventsForEdge } from './query-recent-quiz-events-for-edge';
import type { UntypedTableClient } from './quiz-edge-auto-publish-mapper';
import {
  fetchFinalizedEdgeEventsPage,
  type QuizFinalizationClient,
  RETENTION_MS,
} from './quiz-edge-auto-publish-queries';

const START_BUFFER_MS = 2 * 60_000;

export interface QuizEdgeWorkPriority {
  kind: 'idle' | 'quiet' | 'retained' | 'active';
  startWindowAtMs?: number;
}

async function readEventRows<T>(
  read: () => PromiseLike<{ data: T[] | null; error: unknown }>
) {
  try {
    const { data, error } = await read();
    return error || !Array.isArray(data) ? null : data;
  } catch {
    return null;
  }
}

export async function readQuizEdgeWorkPriority(
  client: QuizFinalizationClient,
  nowMs: number
): Promise<QuizEdgeWorkPriority> {
  const signal = AbortSignal.timeout(1_000);
  const [recent, retained] = await Promise.all([
    readEventRows(() =>
      queryRecentQuizEventsForEdge(client, nowMs).abortSignal(signal).limit(1)
    ),
    readEventRows(() =>
      fetchFinalizedEdgeEventsPage(
        client as unknown as UntypedTableClient,
        new Date(nowMs - RETENTION_MS).toISOString(),
        null,
        1,
        signal
      )
    ),
  ]);
  if (recent === null || retained === null) return { kind: 'active' };
  if (recent.length === 0)
    return { kind: retained.length ? 'retained' : 'idle' };

  const next = await readEventRows(() =>
    queryRecentQuizEventsForEdge(client, nowMs, { startCandidatesOnly: true })
      .abortSignal(AbortSignal.timeout(1_000))
      .limit(1)
  );
  if (next === null) return { kind: 'active' };
  const kind = retained.length > 0 ? 'retained' : 'quiet';
  if (next.length === 0) return { kind };
  const candidate = next[0]?.starts_at;
  const startWindowAtMs = Date.parse(candidate ?? '') - START_BUFFER_MS;
  if (!Number.isFinite(startWindowAtMs) || startWindowAtMs <= nowMs) {
    return { kind: 'active' };
  }
  return { kind, startWindowAtMs };
}
