import { z } from 'zod';
import { QuizRoomError } from './contracts';
import { issueEdgeAttestationChallenge } from './edge-attestation';
import {
  isEventsSnapshotFresh,
  parseEventsListQuery,
  parseEventsSnapshotPayload,
  projectEventsSnapshotAtTime,
  type QuizEventsSnapshot,
} from './events-edge-cache';
import { verifySupabaseAccessTokenWithJwks } from './supabase-jwks';
import {
  requireConfiguredSecret,
  verifyInternalCoordinatorAuth,
} from './ticket';

const attestationChallengeBodySchema = z.object({
  eventId: z.string().trim().uuid(),
});
const syncCursorBodySchema = z.object({
  cursor: z.string().trim().min(1).max(128).nullable(),
});
const privacyStateBodySchema = z.object({
  eventId: z.string().trim().uuid(),
  suppressedAttemptIds: z.array(z.string().min(1).max(128)).max(5_000),
  deletedCustomerIds: z.array(z.string().min(1).max(128)).max(5_000),
  mode: z.enum(['append', 'replace']).optional(),
});
const RAW_SNAPSHOT_CACHE_TTL_MS = 2_000;
const MAX_CACHED_SNAPSHOTS = 200;
const rawSnapshotCache = new Map<
  string,
  { fetchedAtMs: number; snapshot: QuizEventsSnapshot }
>();

export function resetRawSnapshotCacheForTests(): void {
  rawSnapshotCache.clear();
}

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
    const {
      stubKey,
      limit: normLimit,
      offset: normOffset,
    } = parseEventsListQuery(url);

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
    const parsedCursor = syncCursorBodySchema.safeParse(
      await deps.readJsonBody(request)
    );
    if (!parsedCursor.success) {
      throw new QuizRoomError(
        'QUIZ_INVALID_INPUT',
        'cursor must be a non-empty string (max 128 chars) or null',
        400
      );
    }
    return stub.fetch('https://coord.internal/internal/sync-cursor', {
      method: 'POST',
      body: JSON.stringify({ cursor: parsedCursor.data.cursor }),
    });
  }

  if (request.method === 'POST' && path === '/api/quiz/admin/privacy-state') {
    verifyInternalCoordinatorAuth(
      request.headers.get('Authorization'),
      deps.coordinatorSecret
    );
    const parsed = privacyStateBodySchema.safeParse(
      await deps.readJsonBody(request)
    );
    if (!parsed.success) {
      throw new QuizRoomError(
        'QUIZ_INVALID_INPUT',
        'Valid eventId, suppressedAttemptIds, and deletedCustomerIds are required',
        400
      );
    }
    const { eventId, suppressedAttemptIds, deletedCustomerIds, mode } =
      parsed.data;
    const coordStub = deps.getCoordinatorStub(eventId);
    return coordStub.fetch('https://coord.internal/internal/privacy-state', {
      method: 'POST',
      body: JSON.stringify({
        eventId,
        suppressedAttemptIds,
        deletedCustomerIds,
        mode: mode ?? 'append',
      }),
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
    const parsed = attestationChallengeBodySchema.safeParse(
      await deps.readJsonBody(request)
    );
    if (!parsed.success) {
      throw new QuizRoomError(
        'QUIZ_INVALID_INPUT',
        'eventId must be a valid UUID',
        400
      );
    }
    const challenge = await issueEdgeAttestationChallenge({
      userId: caller.userId,
      eventId: parsed.data.eventId,
      secret: ticketSecret,
    });
    return deps.jsonResponse(challenge);
  }

  return null;
}
