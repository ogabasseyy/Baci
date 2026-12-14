import type { Ratelimit } from '@upstash/ratelimit';

const REDIS_PREFLIGHT_TIMEOUT_MS = 500;
const REDIS_CONSUME_TIMEOUT_MS = 2_000;

// Tracks Redis sliding-window tokens consumed by race-losing `limiter.limit()`
// calls after a local deadline rejected (0 probes executed), reclaiming at most
// those already-paid tokens within their active window so slow Redis episodes
// never permanently starve warming or exceed the distributed Redis cap.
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

function recordOrphanedToken(
  key: string,
  resetAt: number | undefined,
  windowMs: number,
  now = Date.now()
): void {
  const maxExpiry = now + windowMs;
  const expiresAt =
    typeof resetAt === 'number' && Number.isFinite(resetAt) && resetAt > now
      ? Math.min(resetAt, maxExpiry)
      : maxExpiry;
  const active = (orphanedPaidTokens.get(key) ?? []).filter((ts) => ts > now);
  active.push(expiresAt);
  orphanedPaidTokens.set(key, active);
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

function reclaimOrphanedToken(key: string, now = Date.now()): boolean {
  const active = (orphanedPaidTokens.get(key) ?? []).filter((ts) => ts > now);
  if (active.length === 0) {
    orphanedPaidTokens.delete(key);
    return false;
  }
  active.shift();
  if (active.length === 0) {
    orphanedPaidTokens.delete(key);
  } else {
    orphanedPaidTokens.set(key, active);
  }
  return true;
}

export const giglRedisProbeWindow = {
  REDIS_CONSUME_TIMEOUT_MS,

  resetForTests(): void {
    orphanedPaidTokens.clear();
  },

  recordOrphanedToken,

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
  ): Promise<{ ok: true; reset?: number } | { ok: false; reason: string }> {
    if (reclaimOrphanedToken(key, now)) {
      return { ok: true };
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
        ? { ok: true, reset: result.reset }
        : { ok: false, reason: 'exhausted' };
    } catch (error) {
      timedOut = true;
      throw error;
    }
  },
};
