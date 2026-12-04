import { QuizRoomError } from './contracts';
import { projectEventsSnapshotAtTime } from './events-edge-cache';
import {
  eventsSnapshotIdKey,
  eventsSnapshotSlugKey,
  getSnapshotRevision,
  scheduleRetryHeaders,
} from './events-kv-store';
import {
  clearScheduleCache,
  type EventsReaderDeps,
  loadSchedule,
} from './load-schedule';
import { parseEventsListQuery } from './parse-events-list-query';
import { requireConfiguredSecret, verifyAdmissionTicket } from './ticket';

export {
  cacheRawSnapshot,
  deleteCachedRawSnapshot,
  getCachedRawSnapshot,
} from './load-schedule';
export { parseEventsListQuery };

const REVOCATION_CACHE_TTL_MS = 2_000;
const MAX_CACHED_REVOCATIONS = 200;
const deletedCustomersCache = new Map<
  string,
  { fetchedAtMs: number; deletedIds: Set<string> }
>();

export const resetRawSnapshotCacheForTests = (): void => {
  clearScheduleCache();
  deletedCustomersCache.clear();
};
export function eventsPreflightResponse(): Response {
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers':
        'X-Baci-Quiz-Ticket, X-Baci-Quiz-Pass-Version, Content-Type',
      'Access-Control-Max-Age': '600',
    },
  });
}

export async function authenticateEventsReader(
  request: Request,
  ticketSecret: string | undefined,
  nowMs: number
): Promise<{
  eventId: string;
  merchantId: string;
  customerId: string;
  userId: string;
}> {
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
    eventId: ticket.eventId,
    merchantId: ticket.merchantId,
    customerId: ticket.customerId,
    userId: ticket.userId,
  };
}

async function assertEventsCustomerNotDeleted(
  eventId: string,
  customerId: string,
  nowMs: number,
  getCoordinatorStub: (name: string) => { fetch: typeof fetch }
): Promise<void> {
  const cached = deletedCustomersCache.get(eventId);
  let deletedIds =
    cached && nowMs - cached.fetchedAtMs < REVOCATION_CACHE_TTL_MS
      ? cached.deletedIds
      : undefined;
  if (!deletedIds) {
    const csRes = await getCoordinatorStub(eventId).fetch(
      `https://coord.internal/internal/control-state?eventId=${encodeURIComponent(eventId)}`,
      { method: 'GET' }
    );
    if (csRes.status === 404) {
      deletedIds = new Set();
    } else if (!csRes.ok) {
      throw new QuizRoomError(
        'QUIZ_CONTROL_STATE_UNAVAILABLE',
        'Unable to verify customer revocation state',
        503
      );
    } else {
      const snap = (await csRes.json()) as { deletedCustomerIds?: string[] };
      deletedIds = new Set(
        Array.isArray(snap.deletedCustomerIds) ? snap.deletedCustomerIds : []
      );
    }
    if (deletedCustomersCache.size >= MAX_CACHED_REVOCATIONS) {
      const oldest = deletedCustomersCache.keys().next().value;
      if (oldest !== undefined) deletedCustomersCache.delete(oldest);
    }
    deletedCustomersCache.set(eventId, { fetchedAtMs: nowMs, deletedIds });
  }
  if (deletedIds.has(customerId)) {
    throw new QuizRoomError(
      'QUIZ_CUSTOMER_DELETED',
      'Customer account is no longer active',
      403
    );
  }
}

export async function handleEdgeEventsGet(
  request: Request,
  url: URL,
  deps: EventsReaderDeps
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
  await assertEventsCustomerNotDeleted(
    caller.eventId,
    caller.customerId,
    nowMs,
    deps.getCoordinatorStub
  );
  const callerKey = eventsSnapshotIdKey(caller.merchantId);
  let canonicalRevision: number | undefined;
  if (stubKey !== callerKey) {
    if (!stubKey.startsWith('events-snapshot:slug:')) throw forbiddenStore();
    // Verify the slug against the caller's own schedule before probing an alias.
    const canonical = await loadSchedule(callerKey, nowMs, deps);
    if (canonical instanceof Response) return canonical;
    if (
      canonical.merchantId !== caller.merchantId ||
      !canonical.merchantSlug ||
      eventsSnapshotSlugKey(canonical.merchantSlug) !== stubKey
    )
      throw forbiddenStore();
    canonicalRevision = getSnapshotRevision(canonical);
  }
  const snapshot = await loadSchedule(stubKey, nowMs, deps);
  if (snapshot instanceof Response) return snapshot;
  if (caller.merchantId !== snapshot.merchantId) throw forbiddenStore();
  const revision = getSnapshotRevision(snapshot);
  if (canonicalRevision !== undefined && revision !== canonicalRevision) {
    return deps.jsonResponse(
      {
        error: 'Schedule aliases are updating',
        code: 'QUIZ_SNAPSHOT_REVISION_MISMATCH',
      },
      503,
      scheduleRetryHeaders
    );
  }
  const headers: Record<string, string> = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Expose-Headers':
      'X-Baci-Quiz-Has-Test-Events, X-Baci-Quiz-Snapshot-Version',
    'Cache-Control': 'no-store',
    'X-Baci-Quiz-Snapshot-Version': String(revision),
  };
  if (snapshot.hasActiveTestEvents) {
    headers['X-Baci-Quiz-Has-Test-Events'] = '1';
  }
  const page = projectEventsSnapshotAtTime(snapshot, nowMs, {
    limit: normLimit,
    offset: normOffset,
  });
  if (request.headers.get('X-Baci-Quiz-Pass-Version') !== 'bqp1') {
    page.events = page.events.map(
      ({ edgeAdmissionEnabled: _admission, ...event }) => event
    );
  }
  return deps.jsonResponse(page, 200, headers);
}

function forbiddenStore() {
  return new QuizRoomError(
    'QUIZ_FORBIDDEN',
    'Not authorized for this store',
    403
  );
}
