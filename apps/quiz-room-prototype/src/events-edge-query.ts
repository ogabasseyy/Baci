import { QuizRoomError } from './contracts';
import {
  isEventsSnapshotFresh,
  projectEventsSnapshotAtTime,
  type QuizEventsSnapshot,
} from './events-edge-cache';
import { requireConfiguredSecret, verifyAdmissionTicket } from './ticket';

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

export function eventsPreflightResponse(): Response {
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'X-Baci-Quiz-Ticket, Content-Type',
      'Access-Control-Max-Age': '600',
    },
  });
}

export async function authenticateEventsReader(
  request: Request,
  ticketSecret: string | undefined,
  nowMs: number
): Promise<{ merchantId: string; customerId: string; userId: string }> {
  const ticketHeader = request.headers.get('X-Baci-Quiz-Ticket')?.trim();
  if (!ticketHeader) {
    throw new QuizRoomError(
      'QUIZ_AUTH_REQUIRED',
      'Signed merchant-scoped ticket required for edge event reads',
      401
    );
  }
  const secret = requireConfiguredSecret(ticketSecret, 'QUIZ_TICKET_SECRET');
  const ticket = await verifyAdmissionTicket(ticketHeader, { secret, nowMs });
  return {
    merchantId: ticket.merchantId,
    customerId: ticket.customerId,
    userId: ticket.userId,
  };
}

export async function handleEdgeEventsGet(
  request: Request,
  url: URL,
  deps: {
    ticketSecret?: string;
    getCoordinatorStub(name: string): { fetch: typeof fetch };
    jsonResponse(
      data: unknown,
      status?: number,
      headers?: Record<string, string>
    ): Response;
  }
): Promise<Response> {
  const nowMs = Date.now();
  const caller = await authenticateEventsReader(
    request,
    deps.ticketSecret,
    nowMs
  );
  const {
    stubKey,
    limit: normLimit,
    offset: normOffset,
  } = parseEventsListQuery(url);
  let snapshot = getCachedRawSnapshot(stubKey, nowMs);
  if (!snapshot) {
    const res = await deps
      .getCoordinatorStub(stubKey)
      .fetch('https://coord.internal/internal/events-snapshot-raw', {
        method: 'GET',
      });
    if (!res.ok) return res;
    snapshot = (await res.json()) as QuizEventsSnapshot;
    if (!isEventsSnapshotFresh(snapshot, nowMs)) {
      return deps.jsonResponse(
        {
          error: 'No fresh cached quiz events snapshot',
          code: 'QUIZ_SNAPSHOT_STALE',
        },
        404
      );
    }
    cacheRawSnapshot(stubKey, snapshot, nowMs);
  }
  if (caller.merchantId !== snapshot.merchantId) {
    throw new QuizRoomError(
      'QUIZ_FORBIDDEN',
      'Not authorized for this store',
      403
    );
  }
  const headers: Record<string, string> = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Expose-Headers':
      'X-Baci-Quiz-Has-Test-Events, X-Baci-Quiz-Snapshot-Version',
    'Cache-Control': 'no-store',
    'X-Baci-Quiz-Snapshot-Version': String(snapshot.updatedAtMs),
  };
  if (snapshot.hasActiveTestEvents) {
    headers['X-Baci-Quiz-Has-Test-Events'] = '1';
  }
  return deps.jsonResponse(
    projectEventsSnapshotAtTime(snapshot, nowMs, {
      limit: normLimit,
      offset: normOffset,
    }),
    200,
    headers
  );
}
