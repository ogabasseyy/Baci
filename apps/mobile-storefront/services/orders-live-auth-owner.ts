import type { Session } from '@supabase/supabase-js';
import { OrderError } from './orders.errors';
import {
  type CheckoutAuth,
  type CheckoutAuthFailureReason,
  type CheckoutAuthOutcome,
  resolveCheckoutAuthDetailed,
} from './orders-auth';

const ACTIVE_SESSION_READ_TIMEOUT_MS = 5_000;

type CheckoutAuthWithGetSession = CheckoutAuth & {
  getSession?: () => Promise<{
    data: { session: Session | null };
    error?: Error | null;
  }>;
};

function isAuthenticatedExpectedOwner(
  expectedOwner: string | undefined
): expectedOwner is string {
  return (
    typeof expectedOwner === 'string' &&
    expectedOwner.length > 0 &&
    expectedOwner !== 'guest'
  );
}

/**
 * Reads the active Supabase session under GoTrue's process lock, bounded so a
 * stalled lock cannot hang checkout. Used only as a recovery fallback when a
 * direct storage read missed an in-flight rotation or write.
 */
export async function readActiveCheckoutSession(
  auth: Pick<CheckoutAuthWithGetSession, 'getSession'>,
  timeoutMs = ACTIVE_SESSION_READ_TIMEOUT_MS
): Promise<Session | null> {
  if (typeof auth.getSession !== 'function') {
    return null;
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });

  try {
    const response = await Promise.race([auth.getSession(), timeout]);
    if (!response || response.error || !response.data.session?.access_token) {
      return null;
    }
    return response.data.session;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function resolveCheckoutOrderAuth({
  auth,
  expectedOwner,
  initialStoredSession,
  readCurrentStoredSession,
}: {
  auth: CheckoutAuthWithGetSession;
  expectedOwner?: string;
  initialStoredSession: Session | null;
  readCurrentStoredSession: () => Promise<Session | null>;
}): Promise<{
  outcome: CheckoutAuthOutcome;
  storedSession: Session | null;
}> {
  const authenticatedOwner = isAuthenticatedExpectedOwner(expectedOwner);
  let storedSession = initialStoredSession;

  if (!storedSession && authenticatedOwner) {
    const activeSession = await readActiveCheckoutSession(auth);
    if (activeSession?.user?.id === expectedOwner) {
      storedSession = activeSession;
    }
  }

  const readCurrentSession = async (): Promise<Session | null> => {
    const stored = await readCurrentStoredSession();
    if (stored || !authenticatedOwner) {
      return stored;
    }
    return readActiveCheckoutSession(auth);
  };

  let outcome = await resolveCheckoutAuthDetailed(
    auth,
    storedSession,
    undefined,
    readCurrentSession
  );

  if (
    !outcome.result.session &&
    (outcome.failureReason === 'discarded' ||
      outcome.failureReason === 'refresh_rejected') &&
    authenticatedOwner
  ) {
    const activeSession = await readActiveCheckoutSession(auth);
    if (
      activeSession?.user?.id === expectedOwner &&
      activeSession.refresh_token
    ) {
      const rotated =
        !storedSession ||
        activeSession.access_token !== storedSession.access_token ||
        activeSession.refresh_token !== storedSession.refresh_token;
      const isRotatedSessionExpired =
        typeof activeSession.expires_at === 'number' &&
        activeSession.expires_at * 1000 <= Date.now();
      if (rotated && !isRotatedSessionExpired) {
        outcome = {
          result: {
            authorizationHeaders: {
              Authorization: `Bearer ${activeSession.access_token}`,
            },
            canValidateUser: true,
            session: activeSession,
          },
        };
      } else if (rotated || outcome.failureReason === 'discarded') {
        outcome = await resolveCheckoutAuthDetailed(
          auth,
          activeSession,
          undefined,
          readCurrentSession
        );
      }
    }
  }

  return { outcome, storedSession };
}

/**
 * Enforces owner authorization for live (non-queued) authenticated checkouts
 * such as native Oxygen. Maps unrecoverable auth mismatches and refresh
 * failures into typed OrderErrors so checkout prompts re-authentication or
 * connection retry cleanly instead of raising an offline-queue exception.
 */
export function assertLiveCheckoutSendOwner(
  expectedOwner: string | undefined,
  input: {
    authFailureReason?: CheckoutAuthFailureReason;
    resolvedUserIds: readonly (string | undefined)[];
    storageReadInconclusive?: boolean;
    storageUserId?: string;
  }
): void {
  if (!isAuthenticatedExpectedOwner(expectedOwner)) {
    return;
  }

  const resolvedUserIds = input.resolvedUserIds.filter(
    (id): id is string => typeof id === 'string' && id.length > 0
  );

  if (resolvedUserIds.some((id) => id !== expectedOwner)) {
    throw new OrderError(
      'Your account session changed. Please sign in again.',
      'AUTH_ERROR'
    );
  }

  if (resolvedUserIds.includes(expectedOwner)) {
    if (
      !input.storageReadInconclusive &&
      input.storageUserId !== expectedOwner
    ) {
      throw new OrderError(
        input.storageUserId
          ? 'Your account session changed. Please sign in again.'
          : 'Session expired. Please sign in again.',
        'AUTH_ERROR'
      );
    }
    return;
  }

  if (input.storageReadInconclusive) {
    throw new OrderError(
      'Session verification timed out. Please try again.',
      'TIMEOUT_ERROR'
    );
  }

  if (input.storageUserId !== expectedOwner) {
    throw new OrderError(
      'Session expired. Please sign in again.',
      'AUTH_ERROR'
    );
  }

  if (input.authFailureReason === 'refresh_timeout') {
    throw new OrderError(
      'Session refresh timed out. Please try again.',
      'TIMEOUT_ERROR'
    );
  }

  if (input.authFailureReason === 'refresh_transient') {
    throw new OrderError(
      'Unable to verify your session. Please check your connection and try again.',
      'NETWORK_ERROR'
    );
  }

  throw new OrderError('Session expired. Please sign in again.', 'AUTH_ERROR');
}
