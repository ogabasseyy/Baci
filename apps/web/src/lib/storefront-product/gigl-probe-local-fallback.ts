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
export const giglProbeLocalFallback = {
  MAX_TRACKED_BUCKETS,

  resetForTests(): void {
    fallbackWindows.clear();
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
    const cutoff = now - windowMs;
    const existing = fallbackWindows.get(bucketKey);
    const activeTimestamps = (existing?.timestamps ?? []).filter(
      (timestamp) => timestamp > cutoff
    );

    if (activeTimestamps.length >= limit) {
      const oldestActive = activeTimestamps[0] ?? now;
      const alreadyAlerted =
        existing !== undefined &&
        existing.alertedForWindowCutoff >= oldestActive;
      fallbackWindows.delete(bucketKey);
      fallbackWindows.set(bucketKey, {
        timestamps: activeTimestamps,
        alertedForWindowCutoff: alreadyAlerted
          ? existing.alertedForWindowCutoff
          : oldestActive,
      });
      if (!alreadyAlerted) {
        warnOnExhausted();
      }
      return false;
    }

    if (!existing && fallbackWindows.size >= MAX_TRACKED_BUCKETS) {
      pruneExpiredBuckets(cutoff);
      if (fallbackWindows.size >= MAX_TRACKED_BUCKETS) {
        return false;
      }
    }

    activeTimestamps.push(now);
    fallbackWindows.delete(bucketKey);
    fallbackWindows.set(bucketKey, {
      timestamps: activeTimestamps,
      alertedForWindowCutoff: existing?.alertedForWindowCutoff ?? 0,
    });
    return true;
  },
};
