import { z } from 'zod';
import { QuizRoomError } from './contracts';
import { verifyFreshSupabaseSession } from './edge-app-check';
import {
  computePepperedDeviceHash,
  type EdgeGuardEnvConfig,
  enforceEdgeProductionGuards,
} from './edge-check-in-guards';
import type {
  CachedQuizEventEdgeMeta,
  QuizEdgeGuardPolicy,
} from './events-edge-cache';
import { computeOriginCompatibleRoomIndex, formatEdgeRoomId } from './pg-hash';
import { verifyQuizPlayerPass } from './player-pass';
import { verifySupabaseAccessTokenWithJwks } from './supabase-jwks';
import { requireConfiguredSecret, signAdmissionTicket } from './ticket';

const TICKET_GRACE_MS = 60_000;
const EVENT_ID_SCHEMA = z.string().trim().uuid();
const DEVICE_FINGERPRINT_SCHEMA = z
  .string()
  .trim()
  .regex(/^[0-9a-f]{64}$/i);

const edgeCheckInBodySchema = z.object({
  acceptedRulesVersion: z.string().trim().min(1).max(64),
  appVersion: z.string().trim().min(1).max(64),
  checkInRequestId: z.string().trim().uuid(),
  expectedUserId: z.string().trim().min(1).max(128).optional(),
  integrityTier: z.enum(['basic', 'device', 'strong']),
  platform: z.enum(['android', 'ios', 'web']),
  termsAccepted: z.literal(true),
});

export interface EdgeCheckInEventRecord {
  id: string;
  merchantId?: string;
  backendMode?: string;
  mode: 'live' | 'test';
  status: string;
  startsAt: string;
  endsAt: string;
  maxAttempts: number;
  rulesVersion: string;
}

export interface EdgeCheckInDeps extends EdgeGuardEnvConfig {
  getCoordinatorStub: (name: string) => { fetch: typeof fetch };
  readJsonBody: <T>(request: Request) => Promise<T>;
  jsonResponse: (
    data: unknown,
    status?: number,
    headers?: Record<string, string>
  ) => Response;
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  ticketSecret?: string;
  deviceHashPepper?: string;
  nowMs?: number;
}

/**
 * Cloudflare Edge check-in for uncapped live `edge_rooms` quiz events:
 * - Verifies Supabase JWT via JWKS + fresh-session revocation check
 * - Verifies HMAC-signed Quiz Player Pass (0 Postgres `customers` lookups)
 * - Enforces production approval + Firebase App Check attestation when enabled
 * - Enforces atomic DO admission guards (cancellation, deletion, idempotency,
 *   device binding, cross-account device & normalized-email limits)
 * - Computes origin-compatible PostgreSQL `hashtextextended` room assignment
 */
export async function handleEdgeCheckInPost(
  request: Request,
  url: URL,
  eventId: string,
  deps: EdgeCheckInDeps
): Promise<Response> {
  if (!EVENT_ID_SCHEMA.safeParse(eventId).success) {
    throw new QuizRoomError('QUIZ_INVALID_INPUT', 'Invalid eventId', 400);
  }

  const supabaseUrl = requireConfiguredSecret(deps.supabaseUrl, 'SUPABASE_URL');
  const ticketSecret = requireConfiguredSecret(
    deps.ticketSecret,
    'QUIZ_TICKET_SECRET'
  );
  const nowMs = deps.nowMs ?? Date.now();

  const rawBody = await deps.readJsonBody(request);
  const parsedBody = edgeCheckInBodySchema.safeParse(rawBody);
  if (!parsedBody.success) {
    throw new QuizRoomError(
      'QUIZ_INVALID_INPUT',
      'Invalid check-in payload',
      400
    );
  }

  const authHeader = request.headers.get('Authorization');
  const caller = await verifySupabaseAccessTokenWithJwks(authHeader, {
    supabaseUrl,
    nowMs,
    fetchImpl: deps.fetchImpl,
  });
  if (
    parsedBody.data.expectedUserId &&
    parsedBody.data.expectedUserId !== caller.userId
  ) {
    throw new QuizRoomError(
      'QUIZ_IDENTITY_MISMATCH',
      'Caller identity does not match expectedUserId',
      403
    );
  }

  const pass = await verifyQuizPlayerPass(
    request.headers.get('X-Baci-Quiz-Player-Pass'),
    { secret: ticketSecret, expectedUserId: caller.userId, nowMs }
  );

  const rawFingerprint =
    request.headers.get('X-Baci-Quiz-Device-Fingerprint')?.trim() ?? '';
  if (!DEVICE_FINGERPRINT_SCHEMA.safeParse(rawFingerprint).success) {
    throw new QuizRoomError(
      'QUIZ_DEVICE_REQUIRED',
      'Valid 64-char hex device fingerprint is required',
      400
    );
  }

  const snapshotRes = await deps
    .getCoordinatorStub(`events-snapshot:id:${pass.merchantId}`)
    .fetch('https://coord.internal/internal/events-snapshot-raw', {
      method: 'GET',
    });
  if (!snapshotRes.ok) {
    throw new QuizRoomError(
      'QUIZ_EVENT_NOT_FOUND',
      'Event snapshot not available on edge',
      404
    );
  }
  const snapshotData = (await snapshotRes.json()) as {
    merchantId?: string;
    events?: EdgeCheckInEventRecord[];
    eventEdgeMeta?: Record<string, CachedQuizEventEdgeMeta>;
    guardPolicy?: QuizEdgeGuardPolicy;
  };
  if (snapshotData.merchantId !== pass.merchantId) {
    throw new QuizRoomError(
      'QUIZ_PLAYER_PASS_MISMATCH',
      'Quiz player pass merchant does not match snapshot',
      403
    );
  }
  const event = (snapshotData.events ?? []).find((e) => e.id === eventId);
  if (!event) {
    throw new QuizRoomError(
      'QUIZ_EVENT_NOT_FOUND',
      'Quiz event not found in edge snapshot',
      404
    );
  }
  if (event.merchantId && event.merchantId !== pass.merchantId) {
    throw new QuizRoomError(
      'QUIZ_PLAYER_PASS_MISMATCH',
      'Quiz event does not belong to pass merchant',
      403
    );
  }
  if (event.mode !== 'live') {
    throw new QuizRoomError(
      'QUIZ_EDGE_CHECK_IN_LIVE_ONLY',
      'Test-mode check-ins must verify invites on origin',
      422
    );
  }
  if (event.backendMode !== 'edge_rooms') {
    throw new QuizRoomError(
      'QUIZ_EDGE_CHECK_IN_UNAVAILABLE',
      'Event does not use edge rooms',
      422
    );
  }
  if (event.status !== 'scheduled' && event.status !== 'active') {
    throw new QuizRoomError(
      'QUIZ_EVENT_CLOSED',
      'This quiz is not open for check-in',
      409
    );
  }
  if (event.rulesVersion !== parsedBody.data.acceptedRulesVersion) {
    throw new QuizRoomError(
      'QUIZ_RULES_VERSION_MISMATCH',
      'Accepted rules version does not match event',
      409
    );
  }

  const startsAtMs = Date.parse(event.startsAt);
  const endsAtMs = Date.parse(event.endsAt);
  if (
    !Number.isFinite(startsAtMs) ||
    !Number.isFinite(endsAtMs) ||
    nowMs >= endsAtMs
  ) {
    throw new QuizRoomError(
      'QUIZ_EVENT_CLOSED',
      'This quiz has already ended',
      409
    );
  }

  const edgeMeta = snapshotData.eventEdgeMeta?.[eventId];
  if (
    !edgeMeta ||
    !Number.isInteger(edgeMeta.expectedRoomCount) ||
    edgeMeta.expectedRoomCount < 1 ||
    edgeMeta.expectedRoomCount > 256
  ) {
    throw new QuizRoomError(
      'QUIZ_EDGE_CHECK_IN_UNAVAILABLE',
      'Provisioned room count not available in edge snapshot',
      422
    );
  }
  if (edgeMeta.maxEntrants !== null && edgeMeta.maxEntrants !== undefined) {
    throw new QuizRoomError(
      'QUIZ_EDGE_CHECK_IN_ORIGIN_REQUIRED',
      'Capped events must check in via origin',
      422
    );
  }

  const verifiedAttestationNonce = await enforceEdgeProductionGuards({
    request,
    eventId,
    userId: caller.userId,
    ticketSecret,
    nowMs,
    edgeMeta,
    snapshotPolicy: snapshotData.guardPolicy,
    env: deps,
  });

  await verifyFreshSupabaseSession(authHeader, {
    supabaseUrl,
    supabaseAnonKey: deps.supabaseAnonKey,
    expectedUserId: caller.userId,
    fetchImpl: deps.fetchImpl,
  });

  const deviceHash = await computePepperedDeviceHash(
    rawFingerprint,
    deps.deviceHashPepper?.trim() || ticketSecret
  );

  const admRes = await deps
    .getCoordinatorStub(eventId)
    .fetch('https://coord.internal/internal/edge-admission', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        eventId,
        merchantId: pass.merchantId,
        customerId: pass.customerId,
        userId: pass.userId,
        deviceHash,
        checkInRequestId: parsedBody.data.checkInRequestId,
        ...(pass.normalizedEmailHash
          ? { normalizedEmailHash: pass.normalizedEmailHash }
          : {}),
        maxEntrants: edgeMeta.maxEntrants,
        ...(verifiedAttestationNonce
          ? { attestationNonce: verifiedAttestationNonce }
          : {}),
        nowMs,
      }),
    });
  if (!admRes.ok) {
    const errBody = (await admRes.json().catch(() => null)) as {
      code?: string;
      error?: string;
    } | null;
    throw new QuizRoomError(
      errBody?.code || 'QUIZ_ADMISSION_UNAVAILABLE',
      errBody?.error || 'Unable to verify edge admission',
      admRes.status >= 400 ? admRes.status : 503
    );
  }
  const admResult = (await admRes.json()) as {
    admissionId: string;
    reused: boolean;
  };

  const roomIndex = computeOriginCompatibleRoomIndex(
    eventId,
    pass.customerId,
    edgeMeta.expectedRoomCount
  );
  const roomId = formatEdgeRoomId(eventId, roomIndex);

  const ticket = await signAdmissionTicket(
    {
      userId: pass.userId,
      customerId: pass.customerId,
      merchantId: pass.merchantId,
      eventId,
      roomId,
      admissionId: admResult.admissionId,
      deviceHash,
      leaderboardUsername: pass.leaderboardUsername,
      expiresAtMs: endsAtMs + TICKET_GRACE_MS,
      mode: 'live',
      issuedAtMs: nowMs,
    },
    ticketSecret
  );

  return deps.jsonResponse({
    admissionId: admResult.admissionId,
    eventId,
    merchantId: pass.merchantId,
    roomId,
    roomIndex,
    leaderboardUsername: pass.leaderboardUsername,
    maxAttempts: event.maxAttempts,
    startsAt: event.startsAt,
    endsAt: event.endsAt,
    rulesVersion: event.rulesVersion,
    reused: Boolean(admResult.reused),
    backendMode: 'edge_rooms' as const,
    edgeBaseUrl: `${url.protocol}//${url.host}`,
    ticket,
  });
}
