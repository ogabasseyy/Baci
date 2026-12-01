import { QuizRoomError } from './contracts';

export const MAX_SNAPSHOT_EVENTS = 200;
export const EVENTS_SNAPSHOT_MAX_AGE_MS = 5 * 60 * 1000;
const DEFAULT_EVENTS_PAGE_LIMIT = 50;
const MAX_EVENTS_PAGE_LIMIT = 100;

const ALLOWED_PUBLIC_EVENT_KEYS = [
  'backendMode',
  'contractVersion',
  'endsAt',
  'id',
  'liveWindowSeconds',
  'maxAttempts',
  'maximumPlaySeconds',
  'mode',
  'prizeName',
  'prizeProduct',
  'questionCount',
  'resultsPublishedAt',
  'rulesVersion',
  'startsAt',
  'status',
  'timePerQuestionSeconds',
  'timeZone',
  'title',
] as const;

export interface CachedQuizEventRecord {
  id: string;
  status: string;
  startsAt?: string | null;
  endsAt?: string | null;
  [key: string]: unknown;
}

export interface QuizEventsSnapshot {
  merchantId: string;
  merchantSlug?: string;
  hasActiveTestEvents?: boolean;
  events: CachedQuizEventRecord[];
  updatedAtMs: number;
}

function sanitizePublicEventRecord(
  item: Record<string, unknown>
): CachedQuizEventRecord {
  const sanitized: Record<string, unknown> = {};
  for (const key of ALLOWED_PUBLIC_EVENT_KEYS) {
    if (item[key] !== undefined) {
      sanitized[key] = item[key];
    }
  }
  return sanitized as CachedQuizEventRecord;
}

export function isEventsSnapshotFresh(
  snapshot: QuizEventsSnapshot | undefined,
  nowMs = Date.now()
): snapshot is QuizEventsSnapshot {
  if (!snapshot) return false;
  if (!Number.isFinite(snapshot.updatedAtMs)) return false;
  const ageMs = nowMs - snapshot.updatedAtMs;
  return ageMs >= -5_000 && ageMs <= EVENTS_SNAPSHOT_MAX_AGE_MS;
}

export function parseEventsSnapshotPayload(
  raw: unknown,
  nowMs = Date.now()
): QuizEventsSnapshot {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new QuizRoomError(
      'QUIZ_INVALID_INPUT',
      'Events snapshot payload must be a JSON object',
      400
    );
  }
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.merchantId !== 'string' ||
    obj.merchantId.trim().length === 0
  ) {
    throw new QuizRoomError(
      'QUIZ_INVALID_INPUT',
      'merchantId is required for events snapshot',
      400
    );
  }
  if (!Array.isArray(obj.events)) {
    throw new QuizRoomError(
      'QUIZ_INVALID_INPUT',
      'events array is required for events snapshot',
      400
    );
  }
  if (obj.events.length > MAX_SNAPSHOT_EVENTS) {
    throw new QuizRoomError(
      'QUIZ_INVALID_INPUT',
      `events snapshot cannot exceed ${MAX_SNAPSHOT_EVENTS} events`,
      400
    );
  }
  const events: CachedQuizEventRecord[] = [];
  for (const item of obj.events) {
    if (
      !item ||
      typeof item !== 'object' ||
      Array.isArray(item) ||
      typeof (item as Record<string, unknown>).id !== 'string' ||
      typeof (item as Record<string, unknown>).status !== 'string'
    ) {
      throw new QuizRoomError(
        'QUIZ_INVALID_INPUT',
        'Each event must include string id and status',
        400
      );
    }
    events.push(sanitizePublicEventRecord(item as Record<string, unknown>));
  }
  const merchantSlug =
    typeof obj.merchantSlug === 'string' && obj.merchantSlug.trim().length > 0
      ? obj.merchantSlug.trim().toLowerCase()
      : undefined;
  const hasActiveTestEvents = obj.hasActiveTestEvents === true;

  return {
    merchantId: obj.merchantId.trim(),
    ...(merchantSlug ? { merchantSlug } : {}),
    ...(hasActiveTestEvents ? { hasActiveTestEvents: true } : {}),
    events,
    updatedAtMs: nowMs,
  };
}

/**
 * Projects a cached merchant quiz events snapshot at the current edge clock:
 * - Promotes `scheduled` events to `active` the exact millisecond `startsAt`
 *   arrives (so 800k waiting-room phones transition immediately without
 *   hammering Vercel/Supabase).
 * - Transitions `active` / `scheduled` events to `finalizing` immediately at
 *   `endsAt` so closed quizzes are never advertised as playable during the
 *   60s grace window.
 * - Filters out events whose `endsAt` has already passed by more than 60s.
 * - Honors `limit` and `offset` pagination.
 * - Injects a fresh `serverNow` timestamp.
 */
export function projectEventsSnapshotAtTime(
  snapshot: QuizEventsSnapshot,
  nowMs = Date.now(),
  paginationInput: { limit?: number; offset?: number } = {}
): {
  contractVersion: 2;
  entryMode: 'free-v1';
  events: CachedQuizEventRecord[];
  pagination: {
    hasMore: boolean;
    limit: number;
    nextOffset: number | null;
    offset: number;
  };
  serverNow: string;
} {
  const limit =
    typeof paginationInput.limit === 'number' &&
    Number.isFinite(paginationInput.limit)
      ? Math.min(
          MAX_EVENTS_PAGE_LIMIT,
          Math.max(1, Math.trunc(paginationInput.limit))
        )
      : DEFAULT_EVENTS_PAGE_LIMIT;
  const offset =
    typeof paginationInput.offset === 'number' &&
    Number.isFinite(paginationInput.offset)
      ? Math.max(0, Math.trunc(paginationInput.offset))
      : 0;

  const projected: CachedQuizEventRecord[] = [];
  for (const event of snapshot.events) {
    const startsAtMs = event.startsAt ? Date.parse(event.startsAt) : Number.NaN;
    const endsAtMs = event.endsAt ? Date.parse(event.endsAt) : Number.NaN;
    // Keep completed events so leaderboard history screens never lose past
    // published quizzes. Only drop non-completed events after the 60s grace
    // window if a snapshot hasn't transitioned them to completed yet.
    if (
      event.status !== 'completed' &&
      Number.isFinite(endsAtMs) &&
      nowMs > endsAtMs + 60_000
    ) {
      continue;
    }
    let effectiveStatus = event.status;
    if (
      (effectiveStatus === 'active' || effectiveStatus === 'scheduled') &&
      Number.isFinite(endsAtMs) &&
      nowMs >= endsAtMs
    ) {
      effectiveStatus = 'finalizing';
    } else if (
      effectiveStatus === 'scheduled' &&
      Number.isFinite(startsAtMs) &&
      nowMs >= startsAtMs &&
      (!Number.isFinite(endsAtMs) || nowMs < endsAtMs)
    ) {
      effectiveStatus = 'active';
    }
    projected.push({
      ...event,
      status: effectiveStatus,
    });
  }

  const page = projected.slice(offset, offset + limit);
  const hasMore = offset + page.length < projected.length;

  return {
    contractVersion: 2,
    entryMode: 'free-v1',
    events: page,
    pagination: {
      hasMore,
      limit,
      nextOffset: hasMore ? offset + page.length : null,
      offset,
    },
    serverNow: new Date(nowMs).toISOString(),
  };
}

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
  const c = rawSnapshotCache.get(key);
  return c &&
    nowMs - c.fetchedAtMs < RAW_SNAPSHOT_CACHE_TTL_MS &&
    isEventsSnapshotFresh(c.snapshot, nowMs)
    ? c.snapshot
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
