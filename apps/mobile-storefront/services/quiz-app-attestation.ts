import { z } from 'zod';
import { createLogger } from '@/lib/logger';
import { quizAttestationChallengeResponseSchema } from '@/schemas/quiz-attestation-schemas';
import {
  QUIZ_EDGE_READ_TIMEOUT_MS,
  requestQuizV2,
} from '@/services/quiz-request';

const log = createLogger('QuizAttestation');

export const QUIZ_APP_CHECK_HEADER = 'X-Firebase-AppCheck';
export const QUIZ_ATTESTATION_NONCE_HEADER = 'X-Baci-Quiz-Attestation-Nonce';

/** Mints a one-time Firebase App Check token (Play Integrity / App Attest). */
export type LimitedUseTokenProvider = () => Promise<string | null>;

let registeredProvider: LimitedUseTokenProvider | null = null;

/**
 * Registers the native App Check token source (Firebase `getLimitedUseToken`).
 * Not wired yet: `@react-native-firebase/app-check` is blocked by pnpm's trust
 * check and needs an owner decision plus a native build. Until it is
 * registered no attestation is sent, and the server (monitor/enforce) decides.
 */
export function registerQuizAttestationTokenProvider(
  provider: LimitedUseTokenProvider | null
): void {
  registeredProvider = provider;
}

async function defaultLimitedUseToken(): Promise<string | null> {
  return registeredProvider ? await registeredProvider() : null;
}

/**
 * Gets a server challenge, then a fresh limited-use App Check token minted
 * AFTER it. Returns the two request headers, or null when the device cannot
 * attest. Never throws: a failed attestation must not crash quiz start; the
 * server refuses the live start itself when it requires attestation.
 */
export async function getQuizAttestationHeaders(
  eventId: string,
  options: { baseUrl?: string; expectedUserId?: string },
  tokenProvider: LimitedUseTokenProvider = defaultLimitedUseToken
): Promise<Record<string, string> | null> {
  // Nothing can attest until a provider is registered: skip the challenge
  // request so an unattestable start is never delayed by it.
  if (tokenProvider === defaultLimitedUseToken && !registeredProvider) {
    return null;
  }
  try {
    const challenge = await requestQuizV2(
      '/api/quiz/attestation/challenge',
      { body: JSON.stringify({ eventId }), method: 'POST' },
      quizAttestationChallengeResponseSchema,
      options
    );
    const token = await tokenProvider();
    if (!token) return null;
    return {
      [QUIZ_APP_CHECK_HEADER]: token,
      [QUIZ_ATTESTATION_NONCE_HEADER]: challenge.nonce,
    };
  } catch (error) {
    // Keep the real cause visible in dev logs; the server decides the outcome.
    log.warn('Could not obtain a quiz attestation', error);
    return null;
  }
}

/**
 * Obtains a signed `bqc1` attestation challenge directly from the Cloudflare
 * edge Worker before minting a fresh limited-use App Check token, so edge
 * check-in can verify both challenge and token locally without hitting origin.
 */
const edgeQuizAttestationChallengeResponseSchema = z.object({
  nonce: z
    .string()
    .regex(/^bqc1\.[A-Za-z0-9_-]{16,512}\.[A-Za-z0-9_-]{32,128}$/),
  expiresAt: z.string().min(1),
});

export async function getEdgeQuizAttestationHeaders(
  edgeBaseUrl: string,
  accessToken: string,
  eventId: string,
  tokenProvider: LimitedUseTokenProvider = defaultLimitedUseToken,
  timeoutMs = QUIZ_EDGE_READ_TIMEOUT_MS
): Promise<Record<string, string> | null> {
  if (tokenProvider === defaultLimitedUseToken && !registeredProvider) {
    return null;
  }
  const deadlineMs = Date.now() + timeoutMs;
  const controller = new AbortController();
  const fetchTimer = setTimeout(() => controller.abort(), timeoutMs);
  let tokenTimer: ReturnType<typeof setTimeout> | undefined;
  try {
    const res = await fetch(
      `${edgeBaseUrl.replace(/\/+$/, '')}/api/quiz/attestation/challenge`,
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ eventId }),
        signal: controller.signal,
      }
    );
    if (!res.ok) return null;
    const parsed = edgeQuizAttestationChallengeResponseSchema.safeParse(
      await res.json().catch(() => null)
    );
    clearTimeout(fetchTimer);
    if (!parsed.success) return null;

    const remainingMs = deadlineMs - Date.now();
    if (remainingMs <= 0) return null;
    const token = await Promise.race<string | null>([
      tokenProvider(),
      new Promise<null>((resolve) => {
        tokenTimer = setTimeout(() => resolve(null), remainingMs);
      }),
    ]);
    if (!token) return null;
    return {
      [QUIZ_APP_CHECK_HEADER]: token,
      [QUIZ_ATTESTATION_NONCE_HEADER]: parsed.data.nonce,
    };
  } catch (error) {
    log.warn('Could not obtain an edge quiz attestation', error);
    return null;
  } finally {
    clearTimeout(fetchTimer);
    if (tokenTimer !== undefined) clearTimeout(tokenTimer);
  }
}
