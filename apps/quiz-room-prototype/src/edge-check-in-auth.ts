import {
  createRemoteJWKSet,
  errors,
  type JWTVerifyGetKey,
  jwtVerify,
} from 'jose';
import { type QuizControlStateSnapshot, QuizRoomError } from './contracts';
import {
  DEFAULT_CONTROL_STATE_MAX_AGE_MS,
  QuizControlStateStore,
} from './control-state';

const firebaseKeys = createRemoteJWKSet(
  new URL('https://firebaseappcheck.googleapis.com/v1/jwks')
);
// Firebase's limited-use token JTI is consumed durably within one event by
// CustomerAdmissionDO. Cross-event reuse lies outside this replay boundary.
export async function verifyAdmissionAppCheck(
  token: string | null,
  project: string | undefined,
  appIds: string | undefined,
  resolveKey: JWTVerifyGetKey = firebaseKeys
) {
  if (!project || !appIds?.trim())
    throw new QuizRoomError(
      'QUIZ_CONFIG_MISSING',
      'App Check is not configured',
      503
    );
  try {
    const getKey: JWTVerifyGetKey = async (header, jws) => {
      try {
        return await resolveKey(header, jws);
      } catch (error) {
        if (error instanceof errors.JWKSNoMatchingKey) throw error;
        throw new QuizRoomError(
          'QUIZ_ATTESTATION_UNAVAILABLE',
          'App Check verification keys unavailable',
          503
        );
      }
    };
    const { payload } = await jwtVerify(token ?? '', getKey, {
      algorithms: ['RS256'],
      audience: `projects/${project}`,
      issuer: `https://firebaseappcheck.googleapis.com/${project}`,
      requiredClaims: ['exp', 'iat', 'sub', 'jti'],
    });
    if (
      !payload.sub ||
      !appIds
        .split(',')
        .map((id) => id.trim())
        .includes(payload.sub) ||
      !payload.jti?.trim() ||
      !Number.isSafeInteger(payload.exp) ||
      !payload.exp ||
      !payload.iat ||
      payload.iat > Date.now() / 1000 + 30
    )
      throw new Error();
    return { jti: payload.jti, jtiExpiresAtMs: payload.exp * 1000 };
  } catch (error) {
    if (error instanceof QuizRoomError) throw error;
    throw new QuizRoomError(
      'QUIZ_ATTESTATION_INVALID',
      'Invalid App Check token',
      401
    );
  }
}
export function assertAdmissionEligible(
  source: QuizControlStateSnapshot | QuizControlStateStore | null,
  subject: { eventId: string; customerId: string; userId: string },
  nowMs: number
) {
  const state =
    source instanceof QuizControlStateStore ? source.getSnapshot() : source;
  const confirmed = state?.sourceConfirmedAtMs;
  if (
    !state ||
    typeof confirmed !== 'number' ||
    !Number.isSafeInteger(confirmed) ||
    confirmed <= 0 ||
    confirmed > nowMs ||
    nowMs - confirmed > DEFAULT_CONTROL_STATE_MAX_AGE_MS
  )
    throw new QuizRoomError(
      'QUIZ_CONTROL_STATE_STALE',
      'Quiz control source is stale',
      503
    );
  const index =
    source instanceof QuizControlStateStore
      ? source
      : new QuizControlStateStore(state);
  if (
    state.admissionClosed ||
    index.isEventCancelled(subject.eventId) ||
    index.getPublishedEvent(subject.eventId) ||
    index.isCustomerDeleted(subject.customerId) ||
    index.isCustomerBlocked(subject.eventId, subject.customerId) ||
    index.isTesterRevoked(subject.eventId, subject.userId)
  )
    throw new QuizRoomError('QUIZ_FORBIDDEN', 'Admission unavailable', 403);
}
