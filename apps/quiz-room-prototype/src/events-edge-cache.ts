import { QuizRoomError } from './contracts';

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
  events: CachedQuizEventRecord[];
  updatedAtMs: number;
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
  const events: CachedQuizEventRecord[] = [];
  for (const item of obj.events) {
    if (
      !item ||
      typeof item !== 'object' ||
      typeof (item as Record<string, unknown>).id !== 'string' ||
      typeof (item as Record<string, unknown>).status !== 'string'
    ) {
      throw new QuizRoomError(
        'QUIZ_INVALID_INPUT',
        'Each event must include string id and status',
        400
      );
    }
    events.push(item as CachedQuizEventRecord);
  }
  const merchantSlug =
    typeof obj.merchantSlug === 'string' && obj.merchantSlug.trim().length > 0
      ? obj.merchantSlug.trim().toLowerCase()
      : undefined;

  return {
    merchantId: obj.merchantId.trim(),
    ...(merchantSlug ? { merchantSlug } : {}),
    events,
    updatedAtMs: nowMs,
  };
}

/**
 * Projects a cached merchant quiz events snapshot at the current edge clock:
 * - Promotes `scheduled` events to `active` the exact millisecond `startsAt`
 *   arrives (so 800k waiting-room phones transition immediately without
 *   hammering Vercel/Supabase).
 * - Filters out events whose `endsAt` has already passed by more than 60s.
 * - Injects a fresh `serverNow` timestamp.
 */
export function projectEventsSnapshotAtTime(
  snapshot: QuizEventsSnapshot,
  nowMs = Date.now()
): {
  contractVersion: 2;
  entryMode: 'free-v1';
  events: CachedQuizEventRecord[];
  pagination: { hasMore: false; limit: 50; nextOffset: null; offset: 0 };
  serverNow: string;
} {
  const projected: CachedQuizEventRecord[] = [];
  for (const event of snapshot.events) {
    const startsAtMs = event.startsAt ? Date.parse(event.startsAt) : Number.NaN;
    const endsAtMs = event.endsAt ? Date.parse(event.endsAt) : Number.NaN;
    if (Number.isFinite(endsAtMs) && nowMs > endsAtMs + 60_000) {
      continue;
    }
    let effectiveStatus = event.status;
    if (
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

  return {
    contractVersion: 2,
    entryMode: 'free-v1',
    events: projected,
    pagination: { hasMore: false, limit: 50, nextOffset: null, offset: 0 },
    serverNow: new Date(nowMs).toISOString(),
  };
}
