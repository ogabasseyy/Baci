import {
  type QuizEventConfig,
  type QuizMode,
  QuizRoomError,
} from './contracts';
import { base64UrlDecodeString, verifyHmacSha256Base64Url } from './crypto';
import { type AdmissionBindings, admitEdgeCustomer } from './edge-admission';
import { verifyAdmissionAppCheck } from './edge-check-in-auth';
import { verifySupabaseAccessTokenWithJwks } from './supabase-jwks';
import { requireConfiguredSecret, signAdmissionTicket } from './ticket';

interface PlayerPass {
  eventId: string;
  merchantId: string;
  userId: string;
  customerId: string;
  deviceHash: string;
  emailHash: string;
  deviceBinding: string;
  roomId: string;
  roomIndex: number;
  leaderboardUsername: string;
  mode: QuizMode;
  issuedAtMs: number;
  expiresAtMs: number;
}
export type AdmissionRoomConfig = Pick<
  QuizEventConfig,
  | 'eventId'
  | 'merchantId'
  | 'mode'
  | 'rulesVersion'
  | 'startsAtMs'
  | 'endsAtMs'
  | 'maxAttempts'
  | 'status'
> & { maxEntrants: number | null; deviceCap: number };
export async function verifyPlayerPass(
  token: string | null,
  secret: string,
  nowMs: number
) {
  const [prefix, payload, sig, ...rest] = (token ?? '').split('.');
  const invalid = () =>
    new QuizRoomError('QUIZ_PASS_INVALID', 'Invalid quiz player pass', 401);
  if (
    prefix !== 'bqp1' ||
    !payload ||
    !sig ||
    rest.length ||
    !(await verifyHmacSha256Base64Url(`${prefix}.${payload}`, sig, secret))
  )
    throw invalid();
  let pass: PlayerPass;
  try {
    pass = JSON.parse(base64UrlDecodeString(payload));
  } catch {
    throw invalid();
  }
  if (
    !pass ||
    !Number.isSafeInteger(pass.issuedAtMs) ||
    !Number.isSafeInteger(pass.expiresAtMs) ||
    nowMs < pass.issuedAtMs ||
    nowMs >= pass.expiresAtMs ||
    pass.expiresAtMs - pass.issuedAtMs > 7 * 86400000 ||
    pass.mode !== 'live' ||
    typeof pass.leaderboardUsername !== 'string' ||
    !pass.leaderboardUsername.trim() ||
    !Number.isSafeInteger(pass.roomIndex) ||
    pass.roomIndex < 0 ||
    !pass.deviceHash ||
    !pass.merchantId ||
    !pass.eventId ||
    !pass.roomId ||
    !pass.userId ||
    !pass.deviceBinding ||
    !pass.emailHash ||
    !pass.customerId
  )
    throw invalid();
  return pass;
}
type CheckInEnv = AdmissionBindings & {
  SUPABASE_URL?: string;
  QUIZ_TICKET_SECRET?: string;
  QUIZ_APP_CHECK_PROJECT_NUMBER?: string;
  QUIZ_APP_CHECK_APP_IDS?: string;
  QUIZ_EDGE_ADMISSION_ENABLED?: string;
};

export async function edgePlayerCheckIn(
  request: Request,
  eventId: string,
  env: CheckInEnv,
  readRoom: (
    roomId: string,
    subject: Pick<PlayerPass, 'eventId' | 'userId' | 'customerId'>
  ) => Promise<AdmissionRoomConfig>
) {
  if (request.headers.get('X-Baci-Quiz-Contract') !== '2')
    throw new QuizRoomError(
      'QUIZ_CONTRACT_REQUIRED',
      'Quiz contract version 2 required',
      400
    );
  const secret = requireConfiguredSecret(
    env.QUIZ_TICKET_SECRET,
    'QUIZ_TICKET_SECRET'
  );
  const pass = await verifyPlayerPass(
    request.headers.get('X-Baci-Quiz-Player-Pass'),
    secret,
    Date.now()
  );
  const user = await verifySupabaseAccessTokenWithJwks(
    request.headers.get('Authorization'),
    { supabaseUrl: requireConfiguredSecret(env.SUPABASE_URL, 'SUPABASE_URL') }
  );
  const fingerprint = request.headers.get('X-Baci-Quiz-Device-Fingerprint');
  if (pass.eventId !== eventId || user.userId !== pass.userId)
    throw new QuizRoomError(
      'QUIZ_PASS_MISMATCH',
      'Player pass identity mismatch',
      403
    );
  if (
    !fingerprint ||
    !(await verifyHmacSha256Base64Url(
      `fingerprint:${fingerprint}`,
      pass.deviceBinding,
      secret
    ))
  )
    throw new QuizRoomError(
      'QUIZ_DEVICE_MISMATCH',
      'Device identity changed',
      409
    );
  let body: {
    acceptedRulesVersion?: string;
    termsAccepted?: boolean;
    expectedUserId?: string;
    platform?: string;
    checkInRequestId?: string;
    appVersion?: string;
  };
  try {
    body = await request.json();
  } catch {
    throw new QuizRoomError(
      'QUIZ_INVALID_INPUT',
      'Invalid check-in request',
      400
    );
  }
  if (
    body?.termsAccepted !== true ||
    typeof body.acceptedRulesVersion !== 'string' ||
    !body.acceptedRulesVersion.trim() ||
    body.acceptedRulesVersion.length > 64 ||
    (body.platform !== 'android' && body.platform !== 'ios') ||
    typeof body.checkInRequestId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      body.checkInRequestId
    ) ||
    typeof body.appVersion !== 'string' ||
    !body.appVersion.trim() ||
    body.appVersion.length > 64 ||
    (body.expectedUserId !== undefined && body.expectedUserId !== user.userId)
  )
    throw new QuizRoomError(
      'QUIZ_INVALID_INPUT',
      'Invalid check-in identity',
      400
    );
  const token = await verifyAdmissionAppCheck(
    request.headers.get('X-Firebase-AppCheck'),
    env.QUIZ_APP_CHECK_PROJECT_NUMBER,
    env.QUIZ_APP_CHECK_APP_IDS
  );
  const config = await readRoom(pass.roomId, {
    eventId,
    userId: user.userId,
    customerId: pass.customerId,
  });
  const nowMs = Date.now();
  if (
    config.eventId !== eventId ||
    config.merchantId !== pass.merchantId ||
    config.mode !== pass.mode ||
    !['scheduled', 'active'].includes(config.status) ||
    nowMs >= config.endsAtMs
  )
    throw new QuizRoomError('QUIZ_EVENT_CLOSED', 'Quiz event unavailable', 409);
  if (body.acceptedRulesVersion !== config.rulesVersion)
    throw new QuizRoomError(
      'QUIZ_RULES_REQUIRED',
      'Current event rules must be accepted',
      400
    );
  const admission = await admitEdgeCustomer(env, {
    ...token,
    eventId,
    customerId: pass.customerId,
    emailHash: pass.emailHash,
    deviceHash: pass.deviceHash,
    roomId: pass.roomId,
    maxEntrants: config.maxEntrants,
    deviceCap: config.deviceCap,
  });
  const ticket = await signAdmissionTicket(
    {
      eventId,
      userId: pass.userId,
      customerId: pass.customerId,
      merchantId: pass.merchantId,
      roomId: admission.roomId,
      admissionId: admission.admissionId,
      leaderboardUsername: pass.leaderboardUsername,
      deviceHash: pass.deviceHash,
      mode: pass.mode,
      expiresAtMs: config.endsAtMs + 60000,
    },
    secret
  );
  return Response.json(
    {
      ...admission,
      eventId,
      merchantId: pass.merchantId,
      roomIndex: pass.roomIndex,
      leaderboardUsername: pass.leaderboardUsername,
      maxAttempts: config.maxAttempts,
      startsAt: new Date(config.startsAtMs).toISOString(),
      endsAt: new Date(config.endsAtMs).toISOString(),
      rulesVersion: config.rulesVersion,
      reused: admission.reused,
      backendMode: 'edge_rooms',
      edgeBaseUrl: new URL(request.url).origin,
      ticket,
    },
    { headers: { 'Cache-Control': 'private, no-store' } }
  );
}

export function routeEdgePlayerCheckIn(
  request: Request,
  path: string,
  env: CheckInEnv,
  room: (roomId: string) => {
    fetch(request: string, init: RequestInit): Promise<Response>;
  }
): Promise<Response> | null {
  const checkIn = /^\/api\/quiz\/events\/([\w-]+)\/check-in$/.exec(path);
  if (request.method !== 'POST' || !checkIn?.[1]) return null;
  if (env.QUIZ_EDGE_ADMISSION_ENABLED !== 'true')
    throw new QuizRoomError(
      'QUIZ_EDGE_ADMISSION_DISABLED',
      'Edge admission unavailable',
      503
    );
  return edgePlayerCheckIn(
    request,
    checkIn[1],
    env,
    async (roomId, subject) => {
      const response = await room(roomId).fetch(
        'https://room.internal/internal/admission-context',
        { method: 'POST', body: JSON.stringify(subject) }
      );
      if (!response.ok)
        throw new QuizRoomError(
          response.status === 403
            ? 'QUIZ_FORBIDDEN'
            : 'QUIZ_CONTROL_STATE_STALE',
          'Quiz admission context unavailable',
          response.status === 403 ? 403 : 503
        );
      return response.json() as Promise<AdmissionRoomConfig>;
    }
  );
}
