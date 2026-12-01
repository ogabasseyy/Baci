import { QuizRoomError } from './contracts';
import { issueEdgeAttestationChallenge } from './edge-attestation';
import { parseEventsSnapshotPayload } from './events-edge-cache';
import { verifySupabaseAccessTokenWithJwks } from './supabase-jwks';
import {
  requireConfiguredSecret,
  verifyInternalCoordinatorAuth,
} from './ticket';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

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
    const forwardParams = new URLSearchParams({
      limit: String(normLimit),
      offset: String(normOffset),
    });
    const qs = forwardParams.toString();

    const canonicalCacheUrl = new URL(url.origin + url.pathname);
    if (merchantId)
      canonicalCacheUrl.searchParams.set('merchantId', merchantId);
    else if (merchantSlug)
      canonicalCacheUrl.searchParams.set('merchantSlug', merchantSlug);
    canonicalCacheUrl.searchParams.set('limit', String(normLimit));
    canonicalCacheUrl.searchParams.set('offset', String(normOffset));

    const edgeCache =
      typeof caches !== 'undefined' && 'default' in caches
        ? (caches as unknown as { default: Cache }).default
        : null;
    const cacheKey = new Request(canonicalCacheUrl.toString(), {
      method: 'GET',
    });
    if (edgeCache) {
      const cached = await edgeCache.match(cacheKey);
      if (cached) return cached;
    }

    const res = await deps
      .getCoordinatorStub(stubKey)
      .fetch(
        `https://coord.internal/internal/events-snapshot${qs ? `?${qs}` : ''}`,
        { method: 'GET' }
      );
    if (
      edgeCache &&
      res.ok &&
      res.headers.get('X-Baci-Quiz-Has-Test-Events') !== '1'
    ) {
      await edgeCache.put(cacheKey, res.clone()).catch(() => undefined);
    }
    return res;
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
