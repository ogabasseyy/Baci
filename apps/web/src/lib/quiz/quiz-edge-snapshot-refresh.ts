import { createHash } from 'node:crypto';
import {
  pushQuizEventsSnapshotToEdge,
  type QuizEdgeEventsSnapshotInput,
} from './push-quiz-events-snapshot';

// Keep the periodic source revision well within the Worker's five-minute freshness limit.
const SNAPSHOT_HEARTBEAT_MS = 30_000;
const MAX_CACHED_MERCHANTS = 200;

export type QuizSnapshotCache = Map<
  string,
  { signature: string; sourceUpdatedAtMs: number; monotonicMs: number }
>;

export async function pushScheduledQuizSnapshot(
  workerUrl: string,
  input: QuizEdgeEventsSnapshotInput & { sourceUpdatedAtMs: number },
  cache: QuizSnapshotCache,
  options: {
    publicationSecret?: string;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
  }
) {
  const { sourceUpdatedAtMs, ...content } = input;
  const monotonicMs = performance.now();
  const key = `${workerUrl}|${input.merchantId}`;
  const signature = createHash('sha256')
    .update(JSON.stringify(content))
    .digest('hex');
  const previous = cache.get(key);
  if (previous?.signature === signature) {
    const ageMs = sourceUpdatedAtMs - previous.sourceUpdatedAtMs;
    if (
      ageMs >= 0 &&
      ageMs < SNAPSHOT_HEARTBEAT_MS &&
      monotonicMs - previous.monotonicMs < SNAPSHOT_HEARTBEAT_MS
    ) {
      return { pushed: false, reason: 'unchanged' };
    }
  }
  // A failed or superseded push invalidates earlier receipts. In particular,
  // do not reuse an old value if origin content changes back after a failure.
  cache.delete(key);
  const result = await pushQuizEventsSnapshotToEdge(input, {
    ...options,
    confirmSourceRevision: true,
  });
  if (result.confirmedSourceRevision) {
    if (cache.size >= MAX_CACHED_MERCHANTS) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(key, { signature, sourceUpdatedAtMs, monotonicMs });
  }
  return result;
}
