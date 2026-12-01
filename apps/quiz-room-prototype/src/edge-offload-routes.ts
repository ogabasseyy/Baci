import { QuizRoomError } from './contracts';
import { issueEdgeAttestationChallenge } from './edge-attestation';
import {
  isEventsSnapshotFresh,
  parseEventsSnapshotPayload,
  projectEventsSnapshotAtTime,
  type QuizEventsSnapshot,
} from './events-edge-cache';
import { verifySupabaseAccessTokenWithJwks } from './supabase-jwks';
import {
  requireConfiguredSecret,
  verifyInternalCoordinatorAuth,
} from './ticket';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const RAW_SNAPSHOT_CACHE_TTL_MS = 2_000;
const MAX_CACHED_SNAPSHOTS = 200;
const rawSnapshotCache = new Map<
  string,
  { fetchedAtMs: number; snapshot: QuizEventsSnapshot }
>();

function cacheRawSnapshot(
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

export interface EdgeOffloadRouteDeps {
  getCoordinatorStub: (name: string) => { fetch: typeof fetch };
  getResultShardStub: (name: string) => { fetch: typeof fetch };
  readJsonBody: <T>(request: Request) => Promise<T>;
  jsonResponse: (
    data: unknown,
    status?: number,
    headers?: Record<string, string>
  ) => Response;
  coordinatorSecret?: string;
  supabaseUrl?: string;
  ticketSecret?: string;
}

/**
 * Handles edge-offload Worker routes:
 * - `POST /api/quiz/admin/events-snapshot`
 * - `GET  /api/quiz/events`
 * - `GET  /api/quiz/admin/materialize-shards`
 * - `POST /api/quiz/attestation/challenge`
 */
export async function handleEdgeOffloadRoute(
  request: Request,
  url: URL,
  deps: EdgeOffloadRouteDeps
): Promise<Response | null> {
  const path = url.pathname;

  if (request.method === 'POST' && path === '/api/quiz/admin/events-snapshot') {
    verifyInternalCoordinatorAuth(
      request.headers.get('Authorization'),
      deps.coordinatorSecret
    );
    const snapshot = parseEventsSnapshotPayload(
      await deps.readJsonBody(request),
      Date.now()
    );
    const writes: Promise<Response>[] = [
      deps
        .getCoordinatorStub(`events-snapshot:id:${snapshot.merchantId}`)
        .fetch('https://coord.internal/internal/events-snapshot', {
          method: 'POST',
          body: JSON.stringify(snapshot),
        }),
    ];
    if (snapshot.merchantSlug) {
      writes.push(
        deps
          .getCoordinatorStub(`events-snapshot:slug:${snapshot.merchantSlug}`)
          .fetch('https://coord.internal/internal/events-snapshot', {
            method: 'POST',
            body: JSON.stringify(snapshot),
          })
      );
    }
    const results = await Promise.all(writes);
    const failed = results.find((res) => !res.ok);
    if (failed) return failed;
    rawSnapshotCache.delete(`events-snapshot:id:${snapshot.merchantId}`);
    if (snapshot.merchantSlug) {
      rawSnapshotCache.delete(`events-snapshot:slug:${snapshot.merchantSlug}`);
    }
    return deps.jsonResponse({
      ok: true,
      merchantId: snapshot.merchantId,
      eventCount: snapshot.events.length,
      updatedAtMs: snapshot.updatedAtMs,
    });
  }

  if (request.method === 'GET' && path === '/api/quiz/events') {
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

    const stubKey = merchantId
      ? `events-snapshot:id:${merchantId}`
      : `events-snapshot:slug:${merchantSlug}`;
    const rawLimit = url.searchParams.get('limit');
    const rawOffset = url.searchParams.get('offset');
    const parsedLimit = rawLimit !== null ? Number.parseInt(rawLimit, 10) : 50;
    const parsedOffset =
      rawOffset !== null ? Number.parseInt(rawOffset, 10) : 0;
    const normLimit = Number.isFinite(parsedLimit)
      ? Math.min(100, Math.max(1, parsedLimit))
      : 50;
    const normOffset = Number.isFinite(parsedOffset)
      ? Math.max(0, parsedOffset)
      : 0;

    const nowMs = Date.now();
    const cached = rawSnapshotCache.get(stubKey);
    let snapshot: QuizEventsSnapshot | undefined;
    if (
      cached &&
      nowMs - cached.fetchedAtMs < RAW_SNAPSHOT_CACHE_TTL_MS &&
      isEventsSnapshotFresh(cached.snapshot, nowMs)
    ) {
      snapshot = cached.snapshot;
    } else {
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

    // Project fresh at the exact request clock so serverNow and startsAt/endsAt
    // transitions are never stale across the 2s raw snapshot cache window.
    const headers: Record<string, string> = { 'Cache-Control': 'no-store' };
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

  if (
    request.method === 'GET' &&
    path === '/api/quiz/admin/materialize-shards'
  ) {
    verifyInternalCoordinatorAuth(
      request.headers.get('Authorization'),
      deps.coordinatorSecret
    );
    const eventId = url.searchParams.get('eventId')?.trim() ?? '';
    if (!eventId) {
      throw new QuizRoomError(
        'QUIZ_INVALID_INPUT',
        'eventId query parameter is required',
        400
      );
    }
    return deps
      .getResultShardStub(`${eventId}:shard:0`)
      .fetch(
        `https://shard.internal/internal/is-materialized?eventId=${encodeURIComponent(eventId)}`,
        { method: 'GET' }
      );
  }

  if (
    (request.method === 'GET' || request.method === 'POST') &&
    path === '/api/quiz/admin/sync-cursor'
  ) {
    verifyInternalCoordinatorAuth(
      request.headers.get('Authorization'),
      deps.coordinatorSecret
    );
    const key = url.searchParams.get('key')?.trim() ?? 'auto_publish';
    if (!/^[a-z0-9_-]{1,32}$/i.test(key)) {
      throw new QuizRoomError('QUIZ_INVALID_INPUT', 'Invalid cursor key', 400);
    }
    const stub = deps.getCoordinatorStub(`sync-cursor:${key}`);
    if (request.method === 'GET') {
      return stub.fetch('https://coord.internal/internal/sync-cursor', {
        method: 'GET',
      });
    }
    const body = await deps.readJsonBody<{ cursor?: string | null }>(request);
    return stub.fetch('https://coord.internal/internal/sync-cursor', {
      method: 'POST',
      body: JSON.stringify({ cursor: body.cursor ?? null }),
    });
  }

  if (request.method === 'POST' && path === '/api/quiz/attestation/challenge') {
    const supabaseUrl = requireConfiguredSecret(
      deps.supabaseUrl,
      'SUPABASE_URL'
    );
    const ticketSecret = requireConfiguredSecret(
      deps.ticketSecret,
      'QUIZ_TICKET_SECRET'
    );
    const caller = await verifySupabaseAccessTokenWithJwks(
      request.headers.get('Authorization'),
      { supabaseUrl }
    );
    const body = await deps.readJsonBody<{ eventId?: string }>(request);
    if (typeof body.eventId !== 'string' || body.eventId.trim().length === 0) {
      throw new QuizRoomError('QUIZ_INVALID_INPUT', 'eventId is required', 400);
    }
    const challenge = await issueEdgeAttestationChallenge({
      userId: caller.userId,
      eventId: body.eventId.trim(),
      secret: ticketSecret,
    });
    return deps.jsonResponse(challenge);
  }

  return null;
}
