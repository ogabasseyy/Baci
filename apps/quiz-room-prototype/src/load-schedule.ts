import {
  isEventsSnapshotFresh,
  type QuizEventsSnapshot,
} from './events-edge-cache';
import {
  eventsKvFailureCodes,
  parseStoredEventsSnapshot,
  type QuizEventsKvNamespace,
  readEventsSnapshotFromKv,
  scheduleRetryHeaders,
} from './events-kv-store';

const RAW_SNAPSHOT_CACHE_TTL_MS = 2_000;
const MAX_CACHED_SNAPSHOTS = 200;
const rawSnapshotCache = new Map<
  string,
  { fetchedAtMs: number; snapshot: QuizEventsSnapshot }
>();
export function clearScheduleCache() {
  rawSnapshotCache.clear();
}
export const deleteCachedRawSnapshot = (key: string): void => {
  rawSnapshotCache.delete(key);
};

export function getCachedRawSnapshot(
  key: string,
  nowMs: number
): QuizEventsSnapshot | undefined {
  const cached = rawSnapshotCache.get(key);
  return cached &&
    nowMs - cached.fetchedAtMs < RAW_SNAPSHOT_CACHE_TTL_MS &&
    isEventsSnapshotFresh(cached.snapshot, nowMs)
    ? cached.snapshot
    : undefined;
}

export function cacheRawSnapshot(
  key: string,
  snapshot: QuizEventsSnapshot,
  nowMs: number
): void {
  if (rawSnapshotCache.size >= MAX_CACHED_SNAPSHOTS) {
    const oldest = rawSnapshotCache.keys().next().value;
    if (oldest !== undefined) rawSnapshotCache.delete(oldest);
  }
  rawSnapshotCache.set(key, { fetchedAtMs: nowMs, snapshot });
}

export type EventsReaderDeps = {
  eventsKv?: QuizEventsKvNamespace;
  ticketSecret?: string;
  getCoordinatorStub(name: string): { fetch: typeof fetch };
  jsonResponse(
    data: unknown,
    status?: number,
    headers?: Record<string, string>
  ): Response;
};

export async function loadSchedule(
  stubKey: string,
  nowMs: number,
  deps: EventsReaderDeps
) {
  let snapshot = getCachedRawSnapshot(stubKey, nowMs);
  if (!snapshot) {
    if (deps.eventsKv) {
      const kvResult = await readEventsSnapshotFromKv(
        deps.eventsKv,
        stubKey,
        nowMs
      );
      if (kvResult.status !== 'hit') {
        return deps.jsonResponse(
          {
            error: 'No fresh cached quiz events snapshot',
            code: eventsKvFailureCodes[kvResult.status],
          },
          kvResult.status === 'unavailable' ? 503 : 404,
          scheduleRetryHeaders
        );
      }
      snapshot = kvResult.snapshot;
    } else {
      let res: Response;
      try {
        res = await deps
          .getCoordinatorStub(stubKey)
          .fetch('https://coord.internal/internal/events-snapshot-raw', {
            method: 'GET',
          });
      } catch {
        return coordinatorUnavailable(deps);
      }
      if (res.status === 404) {
        const headers = new Headers(res.headers);
        for (const [name, value] of Object.entries(scheduleRetryHeaders))
          headers.set(name, value);
        return new Response(res.body, { status: res.status, headers });
      }
      if (!res.ok) return coordinatorUnavailable(deps);
      snapshot = parseStoredEventsSnapshot(
        await res.json().catch(() => undefined),
        stubKey
      );
      if (!snapshot) return coordinatorUnavailable(deps);
      if (!isEventsSnapshotFresh(snapshot, nowMs)) {
        return deps.jsonResponse(
          {
            error: 'No fresh cached quiz events snapshot',
            code: 'QUIZ_SNAPSHOT_STALE',
          },
          404,
          scheduleRetryHeaders
        );
      }
    }
    cacheRawSnapshot(stubKey, snapshot, nowMs);
  }
  return snapshot;
}

function coordinatorUnavailable(deps: EventsReaderDeps) {
  return deps.jsonResponse(
    {
      error: 'Coordinator schedule unavailable',
      code: 'QUIZ_SNAPSHOT_UNAVAILABLE',
    },
    503,
    scheduleRetryHeaders
  );
}
