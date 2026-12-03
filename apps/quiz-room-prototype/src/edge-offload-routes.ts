import { z } from 'zod';
import { QuizRoomError } from './contracts';
import { issueEdgeAttestationChallenge } from './edge-attestation';
import {
  parseEventsSnapshotPayload,
  type QuizEventsSnapshot,
} from './events-edge-cache';
import {
  deleteCachedRawSnapshot,
  eventsPreflightResponse,
  handleEdgeEventsGet,
  resetRawSnapshotCacheForTests,
} from './events-edge-query';
import {
  eventsSnapshotIdKey,
  eventsSnapshotSlugKey,
  parseStoredEventsSnapshot,
  type QuizEventsKvNamespace,
} from './events-kv-store';
import { verifySupabaseAccessTokenWithJwks } from './supabase-jwks';
import {
  requireConfiguredSecret,
  verifyInternalCoordinatorAuth,
} from './ticket';

export { resetRawSnapshotCacheForTests };

const attestationChallengeBodySchema = z.object({
  eventId: z.string().trim().uuid(),
});
const syncCursorBodySchema = z.object({
  cursor: z.string().trim().min(1).max(128).nullable(),
  expectedCursor: z.string().trim().min(1).max(128).nullable().optional(),
});
const privacyStateBodySchema = z.object({
  eventId: z.string().trim().uuid(),
  suppressedAttemptIds: z.array(z.string().min(1).max(128)).max(5_000),
  deletedCustomerIds: z.array(z.string().min(1).max(128)).max(5_000),
  mode: z.enum(['append', 'replace']).optional(),
  retentionExpiresAtMs: z.number().int().positive().optional(),
  publishedStatus: z.enum(['completed', 'cancelled']).optional(),
  publishedAtMs: z.number().finite().positive().optional(),
});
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
  eventsKv?: QuizEventsKvNamespace;
  requireEventsKvMirror?: boolean;
  supabaseUrl?: string;
  ticketSecret?: string;
}

const snapshotReceiptSchema = z.object({
  applied: z.boolean(),
  mirrored: z.boolean().optional(),
  snapshot: z.unknown().optional(),
});
async function readSnapshotReceipt(response: Response) {
  const receipt = snapshotReceiptSchema.safeParse(
    await response.json().catch(() => undefined)
  );
  if (!receipt.success)
    throw new QuizRoomError(
      'QUIZ_SNAPSHOT_INVALID',
      'Invalid coordinator receipt',
      503
    );
  return receipt.data;
}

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
    const writeAlias = (key: string, value: QuizEventsSnapshot) =>
      deps
        .getCoordinatorStub(key)
        .fetch('https://coord.internal/internal/events-snapshot', {
          method: 'POST',
          body: JSON.stringify(value),
        });

    const idKey = eventsSnapshotIdKey(snapshot.merchantId);
    const primary = await writeAlias(idKey, snapshot);
    deleteCachedRawSnapshot(idKey);
    if (!primary.ok) return primary;
    const receipt = await readSnapshotReceipt(primary);
    let stored: unknown = receipt.snapshot;
    if (!stored) {
      // During a rolling deploy the prior coordinator returns only a receipt.
      const raw = await deps
        .getCoordinatorStub(idKey)
        .fetch('https://coord.internal/internal/events-snapshot-raw');
      if (!raw.ok) return raw;
      stored = await raw.json().catch(() => undefined);
    }

    const authoritativeSnapshot = parseStoredEventsSnapshot(stored, idKey);
    if (!authoritativeSnapshot) {
      throw new QuizRoomError(
        'QUIZ_SNAPSHOT_INVALID',
        'Invalid coordinator snapshot',
        503
      );
    }
    let slugMirrored: boolean | undefined = true;
    if (authoritativeSnapshot.merchantSlug) {
      const slugKey = eventsSnapshotSlugKey(authoritativeSnapshot.merchantSlug);
      const alias = await writeAlias(slugKey, authoritativeSnapshot);
      deleteCachedRawSnapshot(slugKey);
      if (!alias.ok) return alias;
      slugMirrored = (await readSnapshotReceipt(alias)).mirrored;
    }
    if (
      receipt.mirrored === false ||
      slugMirrored === false ||
      (deps.requireEventsKvMirror &&
        (receipt.mirrored !== true || slugMirrored !== true))
    ) {
      throw new QuizRoomError(
        'QUIZ_SNAPSHOT_MIRROR_FAILED',
        'Failed to mirror the quiz events snapshot',
        503
      );
    }
    return deps.jsonResponse({
      ok: true,
      applied: receipt.applied,
      merchantId: authoritativeSnapshot.merchantId,
      eventCount: authoritativeSnapshot.events.length,
      updatedAtMs: authoritativeSnapshot.updatedAtMs,
      sourceUpdatedAtMs: authoritativeSnapshot.sourceUpdatedAtMs,
    });
  }

  if (request.method === 'OPTIONS' && path === '/api/quiz/events') {
    return eventsPreflightResponse();
  }
  if (request.method === 'GET' && path === '/api/quiz/events') {
    return handleEdgeEventsGet(request, url, deps);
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
      body: JSON.stringify(parsedCursor.data),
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
    const { eventId, ...rest } = parsed.data;
    return deps
      .getCoordinatorStub(eventId)
      .fetch('https://coord.internal/internal/privacy-state', {
        method: 'POST',
        body: JSON.stringify({
          eventId,
          ...rest,
          mode: rest.mode ?? 'append',
        }),
      });
  }

  if (
    request.method === 'OPTIONS' &&
    path === '/api/quiz/attestation/challenge'
  ) {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type',
        'Access-Control-Max-Age': '86400',
      },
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
    return deps.jsonResponse(challenge, 200, {
      'Access-Control-Allow-Origin': '*',
    });
  }

  return null;
}
