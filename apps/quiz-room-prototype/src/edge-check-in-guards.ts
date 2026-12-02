import { QuizRoomError } from './contracts';
import { verifyEdgeFirebaseAppCheckToken } from './edge-app-check';
import { verifyEdgeAttestationChallenge } from './edge-attestation';
import type {
  CachedQuizEventEdgeMeta,
  QuizEdgeGuardPolicy,
} from './events-edge-cache';

const APP_CHECK_HEADER = 'X-Firebase-AppCheck';
const CHALLENGE_HEADER = 'X-Baci-Quiz-Attestation-Nonce';

export interface EdgeGuardEnvConfig {
  quizPhase?: string;
  quizProductionApproved?: string;
  quizAppAttestationMode?: string;
  firebaseAppCheckProjectNumber?: string;
  firebaseAppCheckAllowedAppIds?: readonly string[];
  fetchImpl?: typeof fetch;
}

export function resolveEffectiveGuardPolicy(
  snapshotPolicy: QuizEdgeGuardPolicy | undefined,
  env: EdgeGuardEnvConfig
): QuizEdgeGuardPolicy {
  const envPhase = env.quizPhase?.trim();
  const isProdPhase =
    snapshotPolicy?.phase === 'production' ||
    envPhase === 'production' ||
    (envPhase !== undefined && envPhase !== '' && envPhase !== '1a');
  const envApproved = env.quizProductionApproved?.trim().toLowerCase();
  const envApprovedOk =
    envApproved === undefined ||
    envApproved === '' ||
    envApproved === 'true' ||
    envApproved === '1' ||
    envApproved === 'yes';
  const productionApproved =
    (snapshotPolicy ? snapshotPolicy.productionApproved : true) &&
    envApprovedOk;

  const envAtt = env.quizAppAttestationMode?.trim();
  const envAttEnforce =
    envAtt === 'enforce' ||
    (envAtt !== undefined &&
      envAtt !== '' &&
      envAtt !== 'off' &&
      envAtt !== 'monitor');
  const appAttestationMode: QuizEdgeGuardPolicy['appAttestationMode'] =
    snapshotPolicy?.appAttestationMode === 'enforce' || envAttEnforce
      ? 'enforce'
      : snapshotPolicy?.appAttestationMode === 'monitor' || envAtt === 'monitor'
        ? 'monitor'
        : 'off';

  return {
    phase: isProdPhase ? 'production' : '1a',
    productionApproved,
    appAttestationMode,
  };
}

/**
 * Enforces production approval and Firebase App Check + challenge attestation
 * on edge check-in when production mode is active. Returns the verified
 * challenge nonce (for single-use consumption in the coordinator DO) or undefined.
 */
export async function enforceEdgeProductionGuards(params: {
  request: Request;
  eventId: string;
  userId: string;
  ticketSecret: string;
  nowMs: number;
  edgeMeta: CachedQuizEventEdgeMeta;
  snapshotPolicy: QuizEdgeGuardPolicy | undefined;
  env: EdgeGuardEnvConfig;
}): Promise<string | undefined> {
  const policy = resolveEffectiveGuardPolicy(params.snapshotPolicy, params.env);
  if (policy.phase !== 'production') return undefined;

  if (!policy.productionApproved || !params.edgeMeta.prizeApproved) {
    throw new QuizRoomError(
      'QUIZ_PRODUCTION_NOT_APPROVED',
      'Live quiz is not approved for production',
      403
    );
  }
  if (policy.appAttestationMode !== 'enforce') return undefined;

  const appCheckToken = params.request.headers.get(APP_CHECK_HEADER)?.trim();
  const challengeNonce = params.request.headers.get(CHALLENGE_HEADER)?.trim();
  if (!appCheckToken || !challengeNonce) {
    throw new QuizRoomError(
      'QUIZ_APP_ATTESTATION_REQUIRED',
      'App attestation headers are required for live check-in',
      403
    );
  }
  await verifyEdgeAttestationChallenge(challengeNonce, {
    secret: params.ticketSecret,
    expectedUserId: params.userId,
    expectedEventId: params.eventId,
    nowMs: params.nowMs,
  });
  const projectNumber = params.env.firebaseAppCheckProjectNumber?.trim();
  const allowedAppIds = params.env.firebaseAppCheckAllowedAppIds ?? [];
  if (!projectNumber || allowedAppIds.length === 0) {
    throw new QuizRoomError(
      'QUIZ_EDGE_ATTESTATION_REQUIRED',
      'Edge App Check verifier is not configured; fall back to origin',
      422
    );
  }
  await verifyEdgeFirebaseAppCheckToken(
    appCheckToken,
    { projectNumber, allowedAppIds },
    { nowMs: params.nowMs, fetchImpl: params.env.fetchImpl }
  );
  return challengeNonce;
}

export async function computePepperedDeviceHash(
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
