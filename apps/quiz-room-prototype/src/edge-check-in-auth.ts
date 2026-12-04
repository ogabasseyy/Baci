import {
  createRemoteJWKSet,
  errors,
  type JWTVerifyGetKey,
  jwtVerify,
} from 'jose';
import { QuizRoomError } from './contracts';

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
