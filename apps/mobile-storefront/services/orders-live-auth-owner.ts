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
  usedActiveSessionRecovery: boolean;
}> {
  const authenticatedOwner = isAuthenticatedExpectedOwner(expectedOwner);
  let storedSession = initialStoredSession;
  let usedActiveSessionRecovery = false;

  if (!storedSession && authenticatedOwner) {
    const activeSession = await readActiveCheckoutSession(auth);
    if (activeSession?.user?.id === expectedOwner) {
      storedSession = activeSession;
      usedActiveSessionRecovery = true;
    }
  }

  const readCurrentSession = async (): Promise<Session | null> => {
    const stored = await readCurrentStoredSession();
    if (stored || !authenticatedOwner) {
      return stored;
    }
    const activeSession = await readActiveCheckoutSession(auth);
    if (activeSession?.user?.id === expectedOwner) {
      usedActiveSessionRecovery = true;
    }
    return activeSession;
  };

  let outcome = await resolveCheckoutAuthDetailed(
    auth,
    storedSession,
    undefined,
    readCurrentSession
  );

  const canRecoverRotatedActiveSession =
    outcome.failureReason === 'discarded' ||
    outcome.failureReason === 'refresh_rejected' ||
    outcome.failureReason === 'refresh_transient' ||
    outcome.failureReason === 'refresh_timeout';

  if (
    !outcome.result.session &&
    canRecoverRotatedActiveSession &&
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
        activeSession.expires_at !== undefined &&
        (typeof activeSession.expires_at !== 'number' ||
          !Number.isFinite(activeSession.expires_at) ||
          activeSession.expires_at * 1000 <= Date.now());
      if (rotated && !isRotatedSessionExpired) {
        usedActiveSessionRecovery = true;
        outcome = {
          result: {
            authorizationHeaders: {
              Authorization: `Bearer ${activeSession.access_token}`,
            },
            canValidateUser: true,
            session: activeSession,
          },
        };
      } else if (
        (outcome.failureReason === 'discarded' ||
          outcome.failureReason === 'refresh_rejected') &&
        (rotated || outcome.failureReason === 'discarded')
      ) {
        usedActiveSessionRecovery = true;
        outcome = await resolveCheckoutAuthDetailed(
          auth,
          activeSession,
          undefined,
          readCurrentSession
        );
      }
    }
  }

  return { outcome, storedSession, usedActiveSessionRecovery };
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

/**
 * Verifies send-time owner authorization for live checkouts. When auth
 * resolution recovered from an active GoTrue session because direct storage
 * missed a pending/split-brain write, re-checks `auth.getSession()` if direct
 * storage is still empty without timeout so genuine sign-outs or account
 * switches still fail closed.
 */
export async function verifyLiveCheckoutSendOwner(
  expectedOwner: string | undefined,
  input: {
    auth: Pick<CheckoutAuthWithGetSession, 'getSession'>;
    authFailureReason?: CheckoutAuthFailureReason;
    resolvedUserIds: readonly (string | undefined)[];
    sendSession: { session: Session | null; timedOut: boolean };
    usedActiveSessionRecovery?: boolean;
  }
): Promise<void> {
  const storageReadInconclusive = input.sendSession.timedOut;
  let storageUserId = input.sendSession.session?.user?.id;

  if (
    !storageReadInconclusive &&
    !input.sendSession.session &&
    input.usedActiveSessionRecovery &&
    isAuthenticatedExpectedOwner(expectedOwner)
  ) {
    const activeSession = await readActiveCheckoutSession(input.auth);
    storageUserId = activeSession?.user?.id;
  }

  assertLiveCheckoutSendOwner(expectedOwner, {
    authFailureReason: input.authFailureReason,
    resolvedUserIds: input.resolvedUserIds,
    storageReadInconclusive,
    storageUserId,
  });
}
