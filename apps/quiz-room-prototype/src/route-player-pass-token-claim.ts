import { QuizRoomError } from './contracts';
import { verifyAdmissionAppCheck } from './edge-check-in-auth';
import { playerPassTokenClaimSchema } from './schemas/player-pass-token-claim';
import { verifyInternalCoordinatorAuth } from './ticket';

interface PlayerPassClaimEnv {
  APP_CHECK_JTI: {
    getByName(name: string): {
      consume(owner: string, expiresAtMs: number): Promise<boolean>;
    };
  };
  QUIZ_APP_CHECK_APP_IDS?: string;
  QUIZ_APP_CHECK_PROJECT_NUMBER?: string;
  QUIZ_EDGE_ADMISSION_ENABLED?: string;
  QUIZ_INTERNAL_COORDINATOR_SECRET?: string;
}

export async function routePlayerPassTokenClaim(
  request: Request,
  url: URL,
  env: PlayerPassClaimEnv
): Promise<Response | null> {
  if (
    request.method !== 'POST' ||
    url.pathname !== '/api/quiz/admin/player-pass-token-claim'
  )
    return null;

  verifyInternalCoordinatorAuth(
    request.headers.get('Authorization'),
    env.QUIZ_INTERNAL_COORDINATOR_SECRET
  );
  if (env.QUIZ_EDGE_ADMISSION_ENABLED !== 'true')
    throw new QuizRoomError(
      'QUIZ_EDGE_ADMISSION_DISABLED',
      'Edge admission unavailable',
      503
    );

  const body = await request.json().catch(() => null);
  const input = playerPassTokenClaimSchema.safeParse(body);
  if (!input.success)
    throw new QuizRoomError(
      'QUIZ_INVALID_INPUT',
      'Invalid player-pass claim',
      400
    );

  const { eventId, userId, deviceHash, checkInRequestId } = input.data;
  const { jti, jtiExpiresAtMs } = await verifyAdmissionAppCheck(
    request.headers.get('X-Firebase-AppCheck'),
    env.QUIZ_APP_CHECK_PROJECT_NUMBER,
    env.QUIZ_APP_CHECK_APP_IDS
  );
  const replay = env.APP_CHECK_JTI.getByName(JSON.stringify([eventId, jti]));
  const owner = JSON.stringify([
    'player-pass',
    userId,
    deviceHash,
    checkInRequestId,
  ]);
  if (!(await replay.consume(owner, jtiExpiresAtMs)))
    throw new QuizRoomError(
      'QUIZ_APP_CHECK_REPLAY',
      'App Check token already used',
      401
    );

  return new Response(null, {
    status: 204,
    headers: { 'Cache-Control': 'private, no-store' },
  });
}
