import { createHmac } from 'node:crypto';

const PASS_PREFIX = 'bqp1';

/** 30-day player pass TTL so shoppers pre-warm once per month instead of on quiz night. */
export const QUIZ_PLAYER_PASS_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface QuizPlayerPassClaims {
  userId: string;
  customerId: string;
  merchantId: string;
  leaderboardUsername: string;
  ageVerified: true;
  issuedAtMs: number;
  expiresAtMs: number;
}

/**
 * Signs a 30-day HMAC-SHA256 Quiz Player Pass (`bqp1.<payload>.<sig>`) using
 * `QUIZ_TICKET_SECRET`. Verified directly by the Cloudflare Worker during
 * edge check-in so 800k players don't hit Postgres `customers` on quiz night.
 */
export function signQuizPlayerPass(
  input: Omit<QuizPlayerPassClaims, 'issuedAtMs' | 'expiresAtMs'> & {
    nowMs?: number;
    ttlMs?: number;
  },
  secret: string
): string {
  const nowMs = input.nowMs ?? Date.now();
  const payload: QuizPlayerPassClaims = {
    userId: input.userId,
    customerId: input.customerId,
    merchantId: input.merchantId,
    leaderboardUsername: input.leaderboardUsername,
    ageVerified: input.ageVerified,
    issuedAtMs: nowMs,
    expiresAtMs: nowMs + (input.ttlMs ?? QUIZ_PLAYER_PASS_TTL_MS),
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString(
    'base64url'
  );
  const signingInput = `${PASS_PREFIX}.${encoded}`;
  const sig = createHmac('sha256', secret)
    .update(signingInput)
    .digest('base64url');
  return `${signingInput}.${sig}`;
}
