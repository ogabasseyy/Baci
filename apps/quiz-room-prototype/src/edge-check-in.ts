import { z } from 'zod';
import { QuizRoomError } from './contracts';
import { sha256Hex } from './crypto';
import { verifyFreshSupabaseSession } from './edge-app-check';
import {
  computePepperedDeviceHash,
  type EdgeCheckInEventRecord,
  type EdgeGuardEnvConfig,
  enforceEdgeProductionGuards,
  validateEdgeSnapshotEvent,
} from './edge-check-in-guards';
import { admitAcrossShardedEdgeStores } from './edge-sharded-admission';
import type {
  CachedQuizEventEdgeMeta,
  QuizEdgeGuardPolicy,
} from './events-edge-cache';
import { computeOriginCompatibleRoomIndex, formatEdgeRoomId } from './pg-hash';
import { verifyQuizPlayerPass } from './player-pass';
import { verifySupabaseAccessTokenWithJwks } from './supabase-jwks';
import { requireConfiguredSecret, signAdmissionTicket } from './ticket';

export type { EdgeCheckInEventRecord };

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

export async function hashNormalizedQuizEmailEdge(
  email: string | null | undefined
): Promise<string | undefined> {
  const trimmed = (email ?? '').trim().toLowerCase();
  if (!trimmed) return undefined;
  const parts = trimmed.split('@');
  if (parts.length !== 2) return undefined;
  let local = parts[0] ?? '';
  let domain = parts[1] ?? '';
  if (!local || !domain) return undefined;
  if (domain === 'googlemail.com') domain = 'gmail.com';
  if (domain === 'gmail.com') {
    local = (local.split('+')[0] ?? '').replaceAll('.', '');
  }
  return local ? await sha256Hex(`${local}@${domain}`) : undefined;
}

/**
 * Cloudflare Edge check-in for uncapped live `edge_rooms` quiz events
 * (0 Postgres queries, 0 Vercel origin invocations; preserves Supabase Auth
 * fresh-session revocation checks via `/auth/v1/user`).
 */
export function edgeCheckInPreflightResponse(): Response {
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers':
        'Authorization, Content-Type, X-Baci-Quiz-Contract, X-Baci-Quiz-Device-Fingerprint, X-Baci-Quiz-Player-Pass, X-Firebase-AppCheck, X-Baci-Quiz-Attestation-Nonce',
      'Access-Control-Max-Age': '86400',
    },
  });
}

export async function handleEdgeCheckInPost(
  request: Request,
  url: URL,
  eventId: string,
  deps: EdgeCheckInDeps
): Promise<Response> {
  const supabaseUrl = requireConfiguredSecret(deps.supabaseUrl, 'SUPABASE_URL');
  const ticketSecret = requireConfiguredSecret(
    deps.ticketSecret,
    'QUIZ_TICKET_SECRET'
  );
  const nowMs = deps.nowMs ?? Date.now();

  // Authenticate caller before reading/parsing any request body.
  const authHeader = request.headers.get('Authorization');
  const caller = await verifySupabaseAccessTokenWithJwks(authHeader, {
    supabaseUrl,
    nowMs,
    fetchImpl: deps.fetchImpl,
  });

  if (request.headers.get('X-Baci-Quiz-Contract')?.trim() !== '2') {
    throw new QuizRoomError(
      'QUIZ_CONTRACT_UPGRADE_REQUIRED',
      'Please update the app to join this quiz',
      426
    );
  }

  if (!EVENT_ID_SCHEMA.safeParse(eventId).success) {
    throw new QuizRoomError('QUIZ_INVALID_INPUT', 'Invalid eventId', 400);
  }

  const rawBody = await deps.readJsonBody(request);
  const parsedBody = edgeCheckInBodySchema.safeParse(rawBody);
  if (!parsedBody.success) {
    throw new QuizRoomError(
      'QUIZ_INVALID_INPUT',
      'Invalid check-in payload',
      400
    );
  }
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
  const deviceHashPepper = deps.deviceHashPepper?.trim();
  if (!deviceHashPepper) {
    throw new QuizRoomError(
      'QUIZ_EDGE_CHECK_IN_UNAVAILABLE',
      'Device hash pepper is not configured on edge',
      422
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
  const { event, edgeMeta, guardPolicy, endsAtMs } = validateEdgeSnapshotEvent({
    snapshotData,
    eventId,
    merchantId: pass.merchantId,
    acceptedRulesVersion: parsedBody.data.acceptedRulesVersion,
    nowMs,
  });

  await enforceEdgeProductionGuards({
    request,
    eventId,
    userId: caller.userId,
    ticketSecret,
    nowMs,
    edgeMeta,
    snapshotPolicy: guardPolicy,
    env: deps,
    getCoordinatorStub: deps.getCoordinatorStub,
  });

  const freshSession = await verifyFreshSupabaseSession(authHeader, {
    supabaseUrl,
    supabaseAnonKey: deps.supabaseAnonKey,
    expectedUserId: caller.userId,
    fetchImpl: deps.fetchImpl,
  });
  const liveEmailHash = await hashNormalizedQuizEmailEdge(freshSession.email);
  if (liveEmailHash !== pass.normalizedEmailHash) {
    throw new QuizRoomError(
      'QUIZ_PLAYER_PASS_EXPIRED',
      'Player pass email is out of date; please refresh via origin',
      401
    );
  }

  const deviceHash = await computePepperedDeviceHash(
    rawFingerprint,
    deviceHashPepper
  );
  const admResult = await admitAcrossShardedEdgeStores({
    getCoordinatorStub: deps.getCoordinatorStub,
    eventId,
    merchantId: pass.merchantId,
    customerId: pass.customerId,
    userId: pass.userId,
    deviceHash,
    checkInRequestId: parsedBody.data.checkInRequestId,
    normalizedEmailHash: pass.normalizedEmailHash,
    retentionExpiresAtMs: endsAtMs + 7 * 24 * 60 * 60 * 1000,
    nowMs,
  });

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

  return deps.jsonResponse(
    {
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
      reused: admResult.reused,
      backendMode: 'edge_rooms' as const,
      edgeBaseUrl: `${url.protocol}//${url.host}`,
      ticket,
    },
    200,
    { 'Access-Control-Allow-Origin': '*' }
  );
}
