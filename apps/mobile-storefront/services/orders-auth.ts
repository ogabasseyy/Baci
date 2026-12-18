import {
  isAuthRefreshDiscardedError,
  isAuthRetryableFetchError,
  type Session,
} from '@supabase/supabase-js';
import { createLogger } from '@/lib/logger';

const log = createLogger('Order');
// The auth transport permits an immediate recovery attempt after its first
// four-second deadline. Keep checkout bounded while allowing both attempts
// plus processLock contention headroom.
const CHECKOUT_SESSION_REFRESH_TIMEOUT_MS = 12_000;

export type CheckoutAuth = {
  refreshSession: (currentSession?: {
    refresh_token: string;
    bypass_failure_cache?: boolean;
    require_storage_match?: boolean;
    storage_deadline_at?: number;
  }) => Promise<{
    data: { session: Session | null };
    error: Error | null;
  }>;
};

export type CheckoutAuthFailureReason =
  | 'no_session'
  | 'discarded'
  | 'account_changed'
  | 'refresh_rejected'
  | 'refresh_transient'
  | 'refresh_timeout';

function refreshTimeout(timeoutMs: number): {
  promise: Promise<never>;
  timer: ReturnType<typeof setTimeout> | undefined;
} {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const promise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error('Checkout session refresh timed out')),
      timeoutMs
    );
  });

  return { promise, timer };
}

export type CheckoutAuthResult = {
  authorizationHeaders: Record<string, string>;
  canValidateUser: boolean;
  session: Session | null;
};

export type CheckoutAuthOutcome = {
  failureReason?: CheckoutAuthFailureReason;
  result: CheckoutAuthResult;
};

function checkoutAuthResult(
  session: Session | null,
  canValidateUser: boolean
): CheckoutAuthResult {
  return {
    authorizationHeaders: session?.access_token
      ? { Authorization: `Bearer ${session.access_token}` }
      : {},
    canValidateUser,
    session,
  };
}

const TRANSIENT_TYPE_ERROR_PATTERN = /fetch|network|offline|timed?\s*out/i;

function classifyRefreshFailure(error: unknown): CheckoutAuthFailureReason {
  if (
    error instanceof Error &&
    error.message === 'Checkout session refresh timed out'
  ) {
    return 'refresh_timeout';
  }
  if (
    isAuthRetryableFetchError(error) ||
    (error instanceof TypeError &&
      TRANSIENT_TYPE_ERROR_PATTERN.test(error.message))
  ) {
    return 'refresh_transient';
  }
  if (error && typeof error === 'object') {
    const status = (error as { status?: unknown }).status;
    if (
      typeof status === 'number' &&
      (status === 0 || status === 408 || status >= 500)
    ) {
      return 'refresh_transient';
    }
  }
  return 'refresh_rejected';
}

export async function resolveCheckoutAuthDetailed(
  auth: CheckoutAuth,
  storedSession: Session | null,
  timeoutMs = CHECKOUT_SESSION_REFRESH_TIMEOUT_MS,
  readCurrentSession?: () => Promise<Session | null>
): Promise<CheckoutAuthOutcome> {
  if (!storedSession) {
    return {
      failureReason: 'no_session',
      result: checkoutAuthResult(null, false),
    };
  }

  const refresh = auth.refreshSession({
    bypass_failure_cache: true,
    refresh_token: storedSession.refresh_token,
    require_storage_match: true,
    storage_deadline_at: Date.now() + timeoutMs,
  });
  const timeout = refreshTimeout(timeoutMs);
  try {
    const { data, error } = await Promise.race([refresh, timeout.promise]);
    if (isAuthRefreshDiscardedError(error)) {
      const currentSession = await readCurrentSession?.();
      const sessionRotated =
        currentSession?.access_token !== storedSession.access_token ||
        currentSession?.refresh_token !== storedSession.refresh_token;
      if (currentSession?.user.id === storedSession.user.id && sessionRotated) {
        log.warn(
          'Checkout session rotated during refresh; using the current session'
        );
        return { result: checkoutAuthResult(currentSession, true) };
      }

      log.warn(
        'Checkout session refresh was discarded; omitting stale session'
      );
      return {
        failureReason: 'discarded',
        result: checkoutAuthResult(null, false),
      };
    }

    if (data.session && storedSession.user.id !== data.session.user.id) {
      log.warn(
        'Checkout session identity changed during refresh; omitting authorization'
      );
      return {
        failureReason: 'account_changed',
        result: checkoutAuthResult(null, false),
      };
    }

    if (error || !data.session) {
      log.warn('Unable to refresh checkout session; omitting authorization', {
        error: error?.message ?? 'Refresh returned no session',
      });
      return {
        failureReason: classifyRefreshFailure(error),
        result: checkoutAuthResult(null, false),
      };
    }

    return { result: checkoutAuthResult(data.session, true) };
  } catch (error) {
    log.warn('Unable to refresh checkout session; omitting authorization', {
      error: error instanceof Error ? error.message : 'Unknown error',
    });
    return {
      failureReason: classifyRefreshFailure(error),
      result: checkoutAuthResult(null, false),
    };
  } finally {
    if (timeout.timer) clearTimeout(timeout.timer);
  }
}

export async function resolveCheckoutAuth(
  auth: CheckoutAuth,
  storedSession: Session | null,
  timeoutMs = CHECKOUT_SESSION_REFRESH_TIMEOUT_MS,
  readCurrentSession?: () => Promise<Session | null>
): Promise<CheckoutAuthResult> {
  const { result } = await resolveCheckoutAuthDetailed(
    auth,
    storedSession,
    timeoutMs,
    readCurrentSession
  );
  return result;
}
