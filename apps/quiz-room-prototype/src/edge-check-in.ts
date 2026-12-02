import { z } from 'zod';
import { QuizRoomError } from './contracts';
import { computeShardHashUint32, sha256Hex } from './crypto';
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
  merchantId: string;
  mode: 'live' | 'test';
  status: string;
  startsAt: string;
  endsAt: string;
  maxAttempts: number;
  rulesVersion: string;
  roomCount?: number;
}

export interface EdgeCheckInDeps {
  getCoordinatorStub: (name: string) => { fetch: typeof fetch };
  readJsonBody: <T>(request: Request) => Promise<T>;
  jsonResponse: (
    data: unknown,
    status?: number,
    headers?: Record<string, string>
  ) => Response;
  supabaseUrl?: string;
  ticketSecret?: string;
  deviceHashPepper?: string;
  nowMs?: number;
}

function deterministicUuidFromHex(hex64: string): string {
  const h = hex64.slice(0, 32).toLowerCase();
  // Format as RFC-4122 v5-like deterministic UUID.
  const variantNibble = (
    (Number.parseInt(h[16] ?? '8', 16) & 0x3) |
    0x8
  ).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variantNibble}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

async function computePepperedDeviceHash(
  fingerprint: string,
  pepper: string
): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(pepper),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(fingerprint.toLowerCase())
  );
  return Array.from(new Uint8Array(sig), (b) =>
    b.toString(16).padStart(2, '0')
  ).join('');
}

/**
 * Stateless Cloudflare Edge check-in for live quiz events:
 * - Verifies Supabase JWT locally via JWKS (0 Supabase Auth calls)
 * - Verifies 30-day HMAC-signed Quiz Player Pass (0 Postgres lookups)
 * - Verifies event metadata & deleted-customer revocation via EventCoordinatorDO
 * - Deterministically assigns a room and mints the `bqt1...` admission ticket
 *
 * Test-mode events return 422 so clients fall back to origin for invite checks.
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

  const caller = await verifySupabaseAccessTokenWithJwks(
    request.headers.get('Authorization'),
    { supabaseUrl, nowMs }
  );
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
    .fetch('https://coord.internal/internal/events-snapshot', {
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
    events?: EdgeCheckInEventRecord[];
  };
  const event = (snapshotData.events ?? []).find((e) => e.id === eventId);
  if (!event) {
    throw new QuizRoomError(
      'QUIZ_EVENT_NOT_FOUND',
      'Quiz event not found in edge snapshot',
      404
    );
  }
  if (event.mode !== 'live') {
    throw new QuizRoomError(
      'QUIZ_EDGE_CHECK_IN_LIVE_ONLY',
      'Test-mode check-ins must verify invites on origin',
      422
    );
  }
  if (event.rulesVersion !== parsedBody.data.acceptedRulesVersion) {
    throw new QuizRoomError(
      'QUIZ_RULES_VERSION_MISMATCH',
      'Accepted rules version does not match event',
      409
    );
  }

  const endsAtMs = Date.parse(event.endsAt);
  if (!Number.isFinite(endsAtMs) || nowMs >= endsAtMs) {
    throw new QuizRoomError(
      'QUIZ_EVENT_CLOSED',
      'This quiz has already ended',
      409
    );
  }

  const controlRes = await deps
    .getCoordinatorStub(eventId)
    .fetch(
      `https://coord.internal/internal/control-state?eventId=${encodeURIComponent(eventId)}`,
      { method: 'GET' }
    );
  if (controlRes.ok) {
    const control = (await controlRes.json()) as {
      deletedCustomerIds?: string[];
      cancelledEvents?: string[];
    };
    if (control.cancelledEvents?.includes(eventId)) {
      throw new QuizRoomError(
        'QUIZ_EVENT_CANCELLED',
        'This quiz has been cancelled',
        409
      );
    }
    if (control.deletedCustomerIds?.includes(pass.customerId)) {
      throw new QuizRoomError(
        'QUIZ_CUSTOMER_DELETED',
        'Account is no longer eligible for this quiz',
        403
      );
    }
  }

  const roomCount = Math.max(1, Math.min(256, event.roomCount ?? 16));
  const roomIndex =
    (await computeShardHashUint32(eventId, pass.userId)) % roomCount;
  const roomId = `room-${String(roomIndex + 1).padStart(4, '0')}`;
  const admissionId = deterministicUuidFromHex(
    await sha256Hex(`${eventId}:${pass.userId}`)
  );
  const deviceHash = await computePepperedDeviceHash(
    rawFingerprint,
    deps.deviceHashPepper?.trim() || ticketSecret
  );

  const ticket = await signAdmissionTicket(
    {
      userId: pass.userId,
      customerId: pass.customerId,
      merchantId: pass.merchantId,
      eventId,
      roomId,
      admissionId,
      deviceHash,
      leaderboardUsername: pass.leaderboardUsername,
      expiresAtMs: endsAtMs + TICKET_GRACE_MS,
      mode: 'live',
      issuedAtMs: nowMs,
    },
    ticketSecret
  );

  const edgeBaseUrl = `${url.protocol}//${url.host}`;
  return deps.jsonResponse({
    admissionId,
    eventId,
    merchantId: pass.merchantId,
    roomId,
    roomIndex,
    leaderboardUsername: pass.leaderboardUsername,
    maxAttempts: event.maxAttempts,
    startsAt: event.startsAt,
    endsAt: event.endsAt,
    rulesVersion: event.rulesVersion,
    reused: false,
    backendMode: 'edge_rooms' as const,
    edgeBaseUrl,
    ticket,
  });
}
