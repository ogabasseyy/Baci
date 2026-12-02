import { QuizRoomError } from './contracts';
import {
  base64UrlDecodeString,
  base64UrlEncodeJson,
  hmacSha256Base64Url,
  verifyHmacSha256Base64Url,
} from './crypto';

export const EDGE_ATTESTATION_TTL_MS = 2 * 60 * 1000;
const CHALLENGE_PREFIX = 'bqc1';

export interface EdgeAttestationChallenge {
  nonce: string;
  expiresAt: string;
}

interface ChallengePayload {
  userId: string;
  eventId: string;
  issuedAtMs?: number;
  expiresAtMs: number;
  salt: string;
}

export async function issueEdgeAttestationChallenge(params: {
  userId: string;
  eventId: string;
  secret: string;
  nowMs?: number;
}): Promise<EdgeAttestationChallenge> {
  const nowMs = params.nowMs ?? Date.now();
  const expiresAtMs = nowMs + EDGE_ATTESTATION_TTL_MS;
  const saltBytes = new Uint8Array(12);
  crypto.getRandomValues(saltBytes);
  const salt = Array.from(saltBytes, (b) =>
    b.toString(16).padStart(2, '0')
  ).join('');
  const payload: ChallengePayload = {
    userId: params.userId,
    eventId: params.eventId,
    issuedAtMs: nowMs,
    expiresAtMs,
    salt,
  };
  const encoded = base64UrlEncodeJson(payload);
  const signingInput = `${CHALLENGE_PREFIX}.${encoded}`;
  const sig = await hmacSha256Base64Url(signingInput, params.secret);
  return {
    nonce: `${signingInput}.${sig}`,
    expiresAt: new Date(expiresAtMs).toISOString(),
  };
}

export async function verifyEdgeAttestationChallenge(
  nonce: string,
  options: {
    secret: string;
    expectedUserId: string;
    expectedEventId: string;
    nowMs?: number;
  }
): Promise<{ issuedAtMs: number }> {
  const parts = nonce.split('.');
  if (
    parts.length !== 3 ||
    parts[0] !== CHALLENGE_PREFIX ||
    !parts[1] ||
    !parts[2]
  ) {
    throw new QuizRoomError(
      'QUIZ_ATTESTATION_INVALID',
      'Malformed attestation challenge',
      401
    );
  }
  const ok = await verifyHmacSha256Base64Url(
    `${parts[0]}.${parts[1]}`,
    parts[2],
    options.secret
  );
  if (!ok) {
    throw new QuizRoomError(
      'QUIZ_ATTESTATION_INVALID',
      'Invalid attestation challenge signature',
      401
    );
  }
  let payload: ChallengePayload;
  try {
    payload = JSON.parse(base64UrlDecodeString(parts[1])) as ChallengePayload;
  } catch {
    throw new QuizRoomError(
      'QUIZ_ATTESTATION_INVALID',
      'Malformed attestation challenge payload',
      401
    );
  }
  const nowMs = options.nowMs ?? Date.now();
  if (nowMs >= payload.expiresAtMs) {
    throw new QuizRoomError(
      'QUIZ_ATTESTATION_EXPIRED',
      'Attestation challenge expired',
      401
    );
  }
  if (
    payload.userId !== options.expectedUserId ||
    payload.eventId !== options.expectedEventId
  ) {
    throw new QuizRoomError(
      'QUIZ_ATTESTATION_MISMATCH',
      'Attestation challenge does not match user or event',
      403
    );
  }
  const issuedAtMs =
    typeof payload.issuedAtMs === 'number' &&
    Number.isFinite(payload.issuedAtMs)
      ? payload.issuedAtMs
      : payload.expiresAtMs - EDGE_ATTESTATION_TTL_MS;
  return { issuedAtMs };
}
