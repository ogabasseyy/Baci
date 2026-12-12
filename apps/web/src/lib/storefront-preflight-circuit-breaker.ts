/**
 * Consecutive-failure circuit breaker for storefront preflight transports.
 *
 * Semantics: `openUntil` is set after `threshold` CONSECUTIVE failures; while
 * open, callers skip the RPC and fail open instantly. After `cooldownMs` the
 * breaker admits ONE half-open probe (`activeProbeToken`): concurrent callers
 * fast-fail as open while the probe is in flight. A probe success closes the
 * breaker; a probe failure re-opens immediately for another `cooldownMs`.
 */
export interface StorefrontPreflightCircuitBreakerAttempt {
  /** Record a transport-level failure for this admitted attempt. */
  recordFailure(now?: number): void;
  /** Record a successful round trip for this admitted attempt. */
  recordSuccess(): void;
  /** Release a half-open probe lease if the attempt exited without settling. */
  release(): void;
}

export interface StorefrontPreflightCircuitBreaker {
  /** True when calls should be skipped (fail open) without probing. */
  isOpen(now?: number): boolean;
  /** Non-mutating check: true when open or a half-open probe is in flight. */
  peekOpen(now?: number): boolean;
  /**
   * Atomically admits a call (claiming the single half-open probe when the
   * cooldown elapses), or returns null while open or while a probe is in flight.
   */
  tryAcquire(now?: number): StorefrontPreflightCircuitBreakerAttempt | null;
  /** Record a transport-level failure (timeout / network / 5xx-class). */
  recordFailure(now?: number): void;
  /** Record a successful round trip; fully closes the breaker. */
  recordSuccess(): void;
  /** True exactly once per open transition — callers capture ONE exception. */
  consumeOpenTransition(): boolean;
  /** Test hook. */
  reset(): void;
}

const DEFAULT_THRESHOLD = 5;
const DEFAULT_COOLDOWN_MS = 30_000;

export function createStorefrontPreflightCircuitBreaker(
  options: { threshold?: number; cooldownMs?: number } = {}
): StorefrontPreflightCircuitBreaker {
  const threshold = options.threshold ?? DEFAULT_THRESHOLD;
  const cooldownMs = options.cooldownMs ?? DEFAULT_COOLDOWN_MS;

  let consecutiveFailures = 0;
  let openUntil = 0;
  let openTransitionPending = false;
  let activeProbeToken: symbol | null = null;

  function tryEnterAttempt(
    now: number
  ): { allowed: true; probeToken: symbol | null } | { allowed: false } {
    if (activeProbeToken !== null || openUntil > now) {
      return { allowed: false };
    }
    if (openUntil !== 0) {
      // Cooldown elapsed: admit a single half-open probe while keeping
      // openUntil non-zero until settlement so a released probe stays half-open.
      consecutiveFailures = threshold - 1;
      const probeToken = Symbol('half-open-probe');
      activeProbeToken = probeToken;
      return { allowed: true, probeToken };
    }
    return { allowed: true, probeToken: null };
  }

  function applyFailure(now: number, token?: symbol | null): void {
    if (token !== undefined) {
      if (token !== null) {
        if (activeProbeToken !== token) return;
        activeProbeToken = null;
      } else if (activeProbeToken !== null) {
        return;
      }
    } else {
      activeProbeToken = null;
    }

    consecutiveFailures += 1;
    if (consecutiveFailures >= threshold && openUntil <= now) {
      openUntil = now + cooldownMs;
      openTransitionPending = true;
    }
  }

  function applySuccess(token?: symbol | null): void {
    if (token !== undefined) {
      if (token !== null) {
        if (activeProbeToken !== token) return;
        activeProbeToken = null;
      } else if (activeProbeToken !== null) {
        return;
      }
    } else {
      activeProbeToken = null;
    }

    consecutiveFailures = 0;
    openUntil = 0;
    openTransitionPending = false;
  }

  return {
    isOpen(now = Date.now()) {
      return !tryEnterAttempt(now).allowed;
    },
    peekOpen(now = Date.now()) {
      return activeProbeToken !== null || openUntil > now;
    },
    tryAcquire(now = Date.now()) {
      const entry = tryEnterAttempt(now);
      if (!entry.allowed) return null;

      const { probeToken } = entry;
      let settled = false;
      return {
        recordFailure(failureNow = Date.now()) {
          if (settled) return;
          settled = true;
          applyFailure(failureNow, probeToken);
        },
        recordSuccess() {
          if (settled) return;
          settled = true;
          applySuccess(probeToken);
        },
        release() {
          if (
            !settled &&
            probeToken !== null &&
            activeProbeToken === probeToken
          ) {
            activeProbeToken = null;
          }
        },
      };
    },
    recordFailure(now = Date.now()) {
      applyFailure(now);
    },
    recordSuccess() {
      applySuccess();
    },
    consumeOpenTransition() {
      if (openTransitionPending) {
        openTransitionPending = false;
        return true;
      }
      return false;
    },
    reset() {
      consecutiveFailures = 0;
      openUntil = 0;
      openTransitionPending = false;
      activeProbeToken = null;
    },
  };
}
