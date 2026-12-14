const MAX_TRACKED_BUCKETS = 512;

interface LocalProbeWindow {
  timestamps: number[];
  alertedForWindowCutoff: number;
}

const fallbackWindows = new Map<string, LocalProbeWindow>();

function pruneExpiredBuckets(cutoff: number): void {
  for (const [key, entry] of fallbackWindows) {
    if (entry.timestamps.every((timestamp) => timestamp <= cutoff)) {
      fallbackWindows.delete(key);
    }
  }
}

/**
 * Bounded non-production in-memory sliding-window probe limiter.
 * Sweeps expired windows before capacity checks, refreshes LRU order on live
 * updates, and fails closed instead of evicting an active bucket (so a live
 * merchant's probe budget can never be reset by map eviction).
 */
export interface LocalBucketSpec {
  bucketKey: string;
  cost?: number;
  limit: number;
  warnOnExhausted: () => void;
}

export const giglProbeLocalFallback = {
  MAX_TRACKED_BUCKETS,

  resetForTests(): void {
    fallbackWindows.clear();
  },

  tryConsumeBuckets({
    buckets,
    windowMs,
    now = Date.now(),
  }: {
    buckets: readonly LocalBucketSpec[];
    windowMs: number;
    now?: number;
  }): boolean {
    const cutoff = now - windowMs;
    const prepared: Array<{
      spec: LocalBucketSpec;
      existing: LocalProbeWindow | undefined;
      activeTimestamps: number[];
    }> = [];
    let newBucketsNeeded = 0;

    for (const spec of buckets) {
      const cost = Math.max(1, Math.trunc(spec.cost ?? 1));
      const existing = fallbackWindows.get(spec.bucketKey);
      const activeTimestamps = (existing?.timestamps ?? []).filter(
        (timestamp) => timestamp > cutoff
      );
      if (activeTimestamps.length + cost > spec.limit) {
        const oldestActive = activeTimestamps[0] ?? now;
        const alreadyAlerted =
          existing !== undefined &&
          existing.alertedForWindowCutoff >= oldestActive;
        fallbackWindows.delete(spec.bucketKey);
        fallbackWindows.set(spec.bucketKey, {
          timestamps: activeTimestamps,
          alertedForWindowCutoff: alreadyAlerted
            ? existing.alertedForWindowCutoff
            : oldestActive,
        });
        if (!alreadyAlerted) {
          spec.warnOnExhausted();
        }
        return false;
      }
      if (!existing) {
        newBucketsNeeded += 1;
      }
      prepared.push({ spec, existing, activeTimestamps });
    }

    if (
      newBucketsNeeded > 0 &&
      fallbackWindows.size + newBucketsNeeded > MAX_TRACKED_BUCKETS
    ) {
      pruneExpiredBuckets(cutoff);
      if (fallbackWindows.size + newBucketsNeeded > MAX_TRACKED_BUCKETS) {
        return false;
      }
    }

    for (const { spec, existing, activeTimestamps } of prepared) {
      const cost = Math.max(1, Math.trunc(spec.cost ?? 1));
      for (let idx = 0; idx < cost; idx += 1) {
        activeTimestamps.push(now);
      }
      fallbackWindows.delete(spec.bucketKey);
      fallbackWindows.set(spec.bucketKey, {
        timestamps: activeTimestamps,
        alertedForWindowCutoff: existing?.alertedForWindowCutoff ?? 0,
      });
    }
    return true;
  },

  tryConsumeBucket({
    bucketKey,
    limit,
    windowMs,
    now = Date.now(),
    warnOnExhausted,
  }: {
    bucketKey: string;
    limit: number;
    windowMs: number;
    now?: number;
    warnOnExhausted: () => void;
  }): boolean {
    return giglProbeLocalFallback.tryConsumeBuckets({
      buckets: [{ bucketKey, limit, warnOnExhausted }],
      windowMs,
      now,
    });
  },
};
