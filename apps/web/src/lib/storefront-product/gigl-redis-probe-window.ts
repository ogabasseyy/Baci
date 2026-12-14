import type { Ratelimit } from '@upstash/ratelimit';

const REDIS_PREFLIGHT_TIMEOUT_MS = 500;
const REDIS_CONSUME_TIMEOUT_MS = 2_000;

// Tracks Redis sliding-window tokens consumed by race-losing `limiter.limit()`
// calls after a local deadline rejected (0 probes executed), reclaiming at most
// those already-paid tokens within their original Redis reset window so slow
// Redis episodes never starve warming or exceed the distributed Redis cap.
const orphanedPaidTokens = new Map<string, number[]>();

function withRedisDeadline<T>(
  operation: Promise<T>,
  timeoutMs: number,
  label: string
): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    operation,
    new Promise<never>((_, reject) => {
      timeoutId = setTimeout(
        () => reject(new Error(`Redis GIGL probe ${label} timeout`)),
        timeoutMs
      );
    }),
  ]).finally(() => {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  });
}

function computeBoundedExpiresAt(
  resetAt: number | undefined,
  windowMs: number,
  now: number
): number {
  const maxExpiry = now + windowMs;
  return typeof resetAt === 'number' &&
    Number.isFinite(resetAt) &&
    resetAt > now
    ? Math.min(resetAt, maxExpiry)
    : maxExpiry;
}

function restoreExactOrphanedToken(
  key: string,
  expiresAt: number,
  now = Date.now()
): void {
  if (!Number.isFinite(expiresAt) || expiresAt <= now) {
    return;
  }
  const active = (orphanedPaidTokens.get(key) ?? []).filter((ts) => ts > now);
  active.push(expiresAt);
  orphanedPaidTokens.set(key, active);
}

function recordOrphanedToken(
  key: string,
  resetAt: number | undefined,
  windowMs: number,
  now = Date.now()
): void {
  restoreExactOrphanedToken(
    key,
    computeBoundedExpiresAt(resetAt, windowMs, now),
    now
  );
}

function hasOrphanedToken(key: string, now = Date.now()): boolean {
  const active = (orphanedPaidTokens.get(key) ?? []).filter((ts) => ts > now);
  if (active.length === 0) {
    orphanedPaidTokens.delete(key);
    return false;
  }
  orphanedPaidTokens.set(key, active);
  return true;
}

function reclaimOrphanedToken(key: string, now = Date.now()): number | null {
  const active = (orphanedPaidTokens.get(key) ?? []).filter((ts) => ts > now);
  if (active.length === 0) {
    orphanedPaidTokens.delete(key);
    return null;
  }
  const reclaimedExpiresAt = active.shift() ?? null;
  if (active.length === 0) {
    orphanedPaidTokens.delete(key);
  } else {
    orphanedPaidTokens.set(key, active);
  }
  return reclaimedExpiresAt;
}

export const giglRedisProbeWindow = {
  REDIS_CONSUME_TIMEOUT_MS,

  resetForTests(): void {
    orphanedPaidTokens.clear();
  },

  recordOrphanedToken,
  restoreExactOrphanedToken,

  async preflightHasCapacity(
    limiter: Ratelimit,
    key: string,
    label: string,
    now: number
  ): Promise<boolean> {
    if (hasOrphanedToken(key, now)) {
      return true;
    }
    const preflight = await withRedisDeadline(
      limiter.getRemaining(key),
      REDIS_PREFLIGHT_TIMEOUT_MS,
      label
    );
    return preflight.remaining > 0;
  },

  async consumeWithLateTokenAccounting(
    limiter: Ratelimit,
    key: string,
    windowMs: number,
    now: number
  ): Promise<{ ok: true; expiresAt: number } | { ok: false; reason: string }> {
    const reclaimedExpiresAt = reclaimOrphanedToken(key, now);
    if (reclaimedExpiresAt !== null) {
      return { ok: true, expiresAt: reclaimedExpiresAt };
    }

    let timedOut = false;
    const limitPromise = limiter.limit(key);
    void limitPromise
      .then((result) => {
        if (timedOut && result?.success && result.reason !== 'timeout') {
          recordOrphanedToken(key, result.reset, windowMs);
        }
      })
      .catch(() => undefined);

    try {
      const result = await withRedisDeadline(
        limitPromise,
        REDIS_CONSUME_TIMEOUT_MS,
        'consume'
      );
      if (result.reason === 'timeout') {
        return { ok: false, reason: 'timeout' };
      }
      return result.success
        ? {
            ok: true,
            expiresAt: computeBoundedExpiresAt(result.reset, windowMs, now),
          }
        : { ok: false, reason: 'exhausted' };
    } catch (error) {
      timedOut = true;
      throw error;
    }
  },
};
