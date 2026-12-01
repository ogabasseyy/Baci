import { QuizRoomError } from './contracts';
import {
  isEventsSnapshotFresh,
  type QuizEventsSnapshot,
} from './events-edge-cache';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const RAW_SNAPSHOT_CACHE_TTL_MS = 2_000;
const MAX_CACHED_SNAPSHOTS = 200;
const rawSnapshotCache = new Map<
  string,
  { fetchedAtMs: number; snapshot: QuizEventsSnapshot }
>();

export const resetRawSnapshotCacheForTests = (): void => {
  rawSnapshotCache.clear();
};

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

export function parseEventsListQuery(url: URL): {
  stubKey: string;
  limit: number;
  offset: number;
} {
  const merchantId = url.searchParams.get('merchantId')?.trim();
  const merchantSlug = url.searchParams
    .get('merchantSlug')
    ?.trim()
    .toLowerCase();
  if (!merchantId && !merchantSlug) {
    throw new QuizRoomError(
      'QUIZ_INVALID_INPUT',
      'merchantId or merchantSlug query parameter is required',
      400
    );
  }
  if (merchantId && !UUID_RE.test(merchantId)) {
    throw new QuizRoomError(
      'QUIZ_INVALID_INPUT',
      'merchantId must be a valid UUID',
      400
    );
  }
  if (merchantSlug && !SLUG_RE.test(merchantSlug)) {
    throw new QuizRoomError(
      'QUIZ_INVALID_INPUT',
      'merchantSlug must be a valid store slug',
      400
    );
  }
  const parsedLimit = Number.parseInt(
    url.searchParams.get('limit') ?? '50',
    10
  );
  const parsedOffset = Number.parseInt(
    url.searchParams.get('offset') ?? '0',
    10
  );
  return {
    stubKey: merchantId
      ? `events-snapshot:id:${merchantId}`
      : `events-snapshot:slug:${merchantSlug}`,
    limit: Number.isFinite(parsedLimit)
      ? Math.min(100, Math.max(1, parsedLimit))
      : 50,
    offset: Number.isFinite(parsedOffset) ? Math.max(0, parsedOffset) : 0,
  };
}
