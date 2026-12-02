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

export interface CachedQuizEventEdgeMeta {
  expectedRoomCount: number;
  maxEntrants: number | null;
  prizeApproved: boolean;
}

export interface QuizEdgeGuardPolicy {
  phase: '1a' | 'production';
  productionApproved: boolean;
  appAttestationMode: 'off' | 'monitor' | 'enforce';
}

export interface QuizEventsSnapshot {
  merchantId: string;
  merchantSlug?: string;
  hasActiveTestEvents?: boolean;
  eventEdgeMeta?: Record<string, CachedQuizEventEdgeMeta>;
  guardPolicy?: QuizEdgeGuardPolicy;
  events: CachedQuizEventRecord[];
  updatedAtMs: number;
  sourceUpdatedAtMs?: number;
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
    const rec = item as Record<string, unknown>;
    if (
      (rec.startsAt !== undefined &&
        rec.startsAt !== null &&
        typeof rec.startsAt !== 'string') ||
      (rec.endsAt !== undefined &&
        rec.endsAt !== null &&
        typeof rec.endsAt !== 'string')
    ) {
      throw new QuizRoomError(
        'QUIZ_INVALID_INPUT',
        'Event startsAt and endsAt must be strings or null when provided',
        400
      );
    }
    events.push(sanitizePublicEventRecord(rec));
  }
  const merchantSlug =
    typeof obj.merchantSlug === 'string' && obj.merchantSlug.trim().length > 0
      ? obj.merchantSlug.trim().toLowerCase()
      : undefined;
  const hasActiveTestEvents = obj.hasActiveTestEvents === true;
  const sourceUpdatedAtMs =
    typeof obj.sourceUpdatedAtMs === 'number' &&
    Number.isFinite(obj.sourceUpdatedAtMs) &&
    obj.sourceUpdatedAtMs > 0
      ? Math.trunc(obj.sourceUpdatedAtMs)
      : nowMs;

  let eventEdgeMeta: Record<string, CachedQuizEventEdgeMeta> | undefined;
  if (
    obj.eventEdgeMeta &&
    typeof obj.eventEdgeMeta === 'object' &&
    !Array.isArray(obj.eventEdgeMeta)
  ) {
    const parsedMeta: Record<string, CachedQuizEventEdgeMeta> = {};
    for (const [id, rawMeta] of Object.entries(
      obj.eventEdgeMeta as Record<string, unknown>
    )) {
      if (!rawMeta || typeof rawMeta !== 'object' || Array.isArray(rawMeta))
        continue;
      const m = rawMeta as Record<string, unknown>;
      if (
        typeof m.expectedRoomCount !== 'number' ||
        !Number.isInteger(m.expectedRoomCount) ||
        m.expectedRoomCount < 1 ||
        m.expectedRoomCount > 256
      ) {
        continue;
      }
      const maxEntrants =
        typeof m.maxEntrants === 'number' &&
        Number.isInteger(m.maxEntrants) &&
        m.maxEntrants >= 1
          ? m.maxEntrants
          : null;
      parsedMeta[id] = {
        expectedRoomCount: m.expectedRoomCount,
        maxEntrants,
        prizeApproved: m.prizeApproved === true,
      };
    }
    eventEdgeMeta = parsedMeta;
  }

  let guardPolicy: QuizEdgeGuardPolicy | undefined;
  if (
    obj.guardPolicy &&
    typeof obj.guardPolicy === 'object' &&
    !Array.isArray(obj.guardPolicy)
  ) {
    const gp = obj.guardPolicy as Record<string, unknown>;
    if (
      (gp.phase === '1a' || gp.phase === 'production') &&
      typeof gp.productionApproved === 'boolean' &&
      (gp.appAttestationMode === 'off' ||
        gp.appAttestationMode === 'monitor' ||
        gp.appAttestationMode === 'enforce')
    ) {
      guardPolicy = {
        phase: gp.phase,
        productionApproved: gp.productionApproved,
        appAttestationMode: gp.appAttestationMode,
      };
    }
  }

  return {
    merchantId: obj.merchantId.trim(),
    ...(merchantSlug ? { merchantSlug } : {}),
    ...(hasActiveTestEvents ? { hasActiveTestEvents: true } : {}),
    ...(eventEdgeMeta ? { eventEdgeMeta } : {}),
    ...(guardPolicy ? { guardPolicy } : {}),
    events,
    updatedAtMs: nowMs,
    sourceUpdatedAtMs,
  };
}

/**
 * Projects a cached merchant quiz events snapshot at the current edge clock:
 * - Promotes `scheduled` events to `active` the exact millisecond `startsAt`
 *   arrives (so waiting-room phones transition immediately without hammering
 *   Vercel/Supabase).
 * - Transitions `active` / `scheduled` events to `finalizing` immediately at
 *   `endsAt` and keeps them visible as `finalizing` for the snapshot freshness
 *   window (matching `list_quiz_events_v2`).
 * - Honors `limit` and `offset` pagination and injects a fresh `serverNow`.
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
