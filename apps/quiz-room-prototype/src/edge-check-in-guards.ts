import { QuizRoomError } from './contracts';
import { sha256Hex } from './crypto';
import { verifyEdgeFirebaseAppCheckToken } from './edge-app-check';
import { verifyEdgeAttestationChallenge } from './edge-attestation';
import { postShardClaim } from './edge-sharded-admission';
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

export interface ValidatedEdgeSnapshotEvent {
  event: EdgeCheckInEventRecord;
  edgeMeta: CachedQuizEventEdgeMeta;
  guardPolicy?: QuizEdgeGuardPolicy;
  endsAtMs: number;
}

export function validateEdgeSnapshotEvent(params: {
  snapshotData: {
    merchantId?: string;
    events?: EdgeCheckInEventRecord[];
    eventEdgeMeta?: Record<string, CachedQuizEventEdgeMeta>;
    guardPolicy?: QuizEdgeGuardPolicy;
  };
  eventId: string;
  merchantId: string;
  acceptedRulesVersion: string;
  nowMs: number;
}): ValidatedEdgeSnapshotEvent {
  const { snapshotData, eventId, merchantId, acceptedRulesVersion, nowMs } =
    params;
  if (snapshotData.merchantId !== merchantId) {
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
  if (event.merchantId && event.merchantId !== merchantId) {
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
  if (event.rulesVersion !== acceptedRulesVersion) {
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
  if (edgeMeta.edgeCheckInReady !== true) {
    throw new QuizRoomError(
      'QUIZ_EDGE_CHECK_IN_ORIGIN_REQUIRED',
      'Event predates edge admission indexing and must check in via origin',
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
  if (!snapshotData.guardPolicy) {
    throw new QuizRoomError(
      'QUIZ_EDGE_CHECK_IN_UNAVAILABLE',
      'Guard policy not available in edge snapshot',
      422
    );
  }
  return {
    event,
    edgeMeta,
    guardPolicy: snapshotData.guardPolicy,
    endsAtMs,
  };
}

export function resolveEffectiveGuardPolicy(
  snapshotPolicy: QuizEdgeGuardPolicy | undefined,
  env: EdgeGuardEnvConfig
): QuizEdgeGuardPolicy {
  if (!snapshotPolicy) {
    return {
      phase: 'production',
      productionApproved: false,
      appAttestationMode: 'enforce',
    };
  }
  const envPhase = env.quizPhase?.trim();
  const isProdPhase =
    snapshotPolicy.phase === 'production' ||
    envPhase === 'production' ||
    (envPhase !== undefined && envPhase !== '' && envPhase !== '1a');
  const envApproved = env.quizProductionApproved?.trim().toLowerCase();
  const envApprovedOk =
    !envApproved || ['true', '1', 'yes'].includes(envApproved);
  const productionApproved = snapshotPolicy.productionApproved && envApprovedOk;

  const envAtt = env.quizAppAttestationMode?.trim();
  const envAttEnforce =
    envAtt === 'enforce' ||
    (Boolean(envAtt) && envAtt !== 'off' && envAtt !== 'monitor');
  const appAttestationMode: QuizEdgeGuardPolicy['appAttestationMode'] =
    snapshotPolicy.appAttestationMode === 'enforce' || envAttEnforce
      ? 'enforce'
      : snapshotPolicy.appAttestationMode === 'monitor' || envAtt === 'monitor'
        ? 'monitor'
        : 'off';

  return {
    phase: isProdPhase ? 'production' : '1a',
    productionApproved,
    appAttestationMode,
  };
}

/**
 * Enforces production approval and Firebase App Check + challenge attestation.
 * Consumes BOTH the challenge nonce AND the limited-use App Check token hash
 * atomically in 256-way sharded DOs so neither can be replayed across requests.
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
  getCoordinatorStub: (name: string) => { fetch: typeof fetch };
}): Promise<void> {
  const policy = resolveEffectiveGuardPolicy(params.snapshotPolicy, params.env);
  if (policy.phase !== 'production') return;

  if (!policy.productionApproved || !params.edgeMeta.prizeApproved) {
    throw new QuizRoomError(
      'QUIZ_PRODUCTION_NOT_APPROVED',
      'Live quiz is not approved for production',
      403
    );
  }
  if (policy.appAttestationMode !== 'enforce') return;

  const appCheckToken = params.request.headers.get(APP_CHECK_HEADER)?.trim();
  const challengeNonce = params.request.headers.get(CHALLENGE_HEADER)?.trim();
  if (!appCheckToken || !challengeNonce) {
    throw new QuizRoomError(
      'QUIZ_APP_ATTESTATION_REQUIRED',
      'App attestation headers are required for live check-in',
      403
    );
  }
  const challenge = await verifyEdgeAttestationChallenge(challengeNonce, {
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
  const verifiedToken = await verifyEdgeFirebaseAppCheckToken(
    appCheckToken,
    { projectNumber, allowedAppIds },
    { nowMs: params.nowMs, fetchImpl: params.env.fetchImpl }
  );
  if (verifiedToken.issuedAtMs < challenge.issuedAtMs - 30_000) {
    throw new QuizRoomError(
      'QUIZ_APP_ATTESTATION_REQUIRED',
      'App Check token must be minted after the attestation challenge',
      403
    );
  }

  const [nonceHash, tokenHash] = await Promise.all([
    sha256Hex(challengeNonce),
    sha256Hex(verifiedToken.canonicalToken),
  ]);
  const nonceBucket = Math.floor(challenge.issuedAtMs / 86_400_000);
  const tokenBucket = Math.floor(verifiedToken.issuedAtMs / 86_400_000);
  await Promise.all([
    postShardClaim(
      params.getCoordinatorStub,
      `edge-att-nonce:${nonceBucket}:${nonceHash.slice(0, 2)}`,
      {
        kind: 'single_use',
        key: `att_nonce:${nonceHash}`,
        nowMs: params.nowMs,
        conflictCode: 'QUIZ_APP_ATTESTATION_REQUIRED',
        conflictMessage: 'Attestation challenge nonce has already been used',
      }
    ),
    postShardClaim(
      params.getCoordinatorStub,
      `edge-att-tok:${tokenBucket}:${tokenHash.slice(0, 2)}`,
      {
        kind: 'single_use',
        key: `att_tok:${tokenHash}`,
        nowMs: params.nowMs,
        conflictCode: 'QUIZ_APP_ATTESTATION_REQUIRED',
        conflictMessage: 'Limited-use App Check token has already been used',
      }
    ),
  ]);
}

export { computePepperedDeviceHash } from './edge-admission-purge';
