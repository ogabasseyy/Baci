import type { Session, User } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';

const RECENT_EXCHANGE_TTL_MS = 15_000;
const MAX_RECENT_EXCHANGES = 8;

export interface OAuthCodeExchangeResult {
  data: {
    session: Session | null;
    user: User | null;
  };
  error: {
    code?: string;
    message: string;
  } | null;
  joinedExisting: boolean;
}

type RawExchangeOutcome = Omit<OAuthCodeExchangeResult, 'joinedExisting'>;

const inFlightExchanges = new Map<string, Promise<RawExchangeOutcome>>();
const recentlyExchangedCodes = new Map<string, number>();

function pruneExpiredExchanges(now: number): void {
  for (const [code, expiresAt] of recentlyExchangedCodes) {
    if (expiresAt <= now) {
      recentlyExchangedCodes.delete(code);
    }
  }
}

function recordCompletedExchange(code: string, now: number): void {
  pruneExpiredExchanges(now);
  recentlyExchangedCodes.set(code, now + RECENT_EXCHANGE_TTL_MS);
  while (recentlyExchangedCodes.size > MAX_RECENT_EXCHANGES) {
    const oldestKey = recentlyExchangedCodes.keys().next().value;
    if (oldestKey === undefined) break;
    recentlyExchangedCodes.delete(oldestKey);
  }
}

/**
 * Coordinates PKCE authorization code exchange across `signInWithGoogle` and
 * the `/auth/callback` route so warm deep links never double-exchange a
 * single-use code, while cold-start redirects after an OS background kill can
 * still complete the exchange independently.
 */
export async function exchangeOAuthCodeSingleFlight(
  code: string
): Promise<OAuthCodeExchangeResult> {
  const normalizedCode = code.trim();
  const now = Date.now();
  pruneExpiredExchanges(now);

  const existingPromise = inFlightExchanges.get(normalizedCode);
  if (existingPromise) {
    const outcome = await existingPromise;
    return { ...outcome, joinedExisting: true };
  }

  const completedExpiresAt = recentlyExchangedCodes.get(normalizedCode);
  if (completedExpiresAt !== undefined && completedExpiresAt > now) {
    const {
      data: { session },
      error,
    } = await supabase.auth.getSession();
    return {
      data: {
        session: session ?? null,
        user: session?.user ?? null,
      },
      error: error
        ? {
            code: 'code' in error ? String(error.code) : undefined,
            message: error.message,
          }
        : null,
      joinedExisting: true,
    };
  }

  const exchangePromise: Promise<RawExchangeOutcome> = (async () => {
    const { data, error } =
      await supabase.auth.exchangeCodeForSession(normalizedCode);
    const outcome: RawExchangeOutcome = {
      data: {
        session: data?.session ?? null,
        user: data?.session?.user ?? data?.user ?? null,
      },
      error: error
        ? {
            code: 'code' in error ? String(error.code) : undefined,
            message: error.message,
          }
        : null,
    };
    if (!outcome.error && (outcome.data.session || outcome.data.user)) {
      recordCompletedExchange(normalizedCode, Date.now());
    }
    return outcome;
  })();

  inFlightExchanges.set(normalizedCode, exchangePromise);
  try {
    const outcome = await exchangePromise;
    return { ...outcome, joinedExisting: false };
  } finally {
    if (inFlightExchanges.get(normalizedCode) === exchangePromise) {
      inFlightExchanges.delete(normalizedCode);
    }
  }
}

export function resetOAuthCodeExchangeForTest(): void {
  inFlightExchanges.clear();
  recentlyExchangedCodes.clear();
}
