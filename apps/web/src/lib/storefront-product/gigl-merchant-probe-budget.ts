const MAX_DISCOVERIES_PER_MERCHANT_WINDOW = 4;
const MERCHANT_DISCOVERY_WINDOW_MS = 10 * 60_000;
const MAX_TRACKED_MERCHANTS = 512;

/**
 * Per-serverless-instance sliding-window cap on cold GIGL schema benchmark
 * discoveries. Completed benchmark tariffs share across Vercel instances via
 * Next.js `'use cache'` (`cacheLife('hours')` in
 * `fetchCachedGiglNigeriaBenchmarkRates`), while this in-memory cap bounds
 * cold stampedes per instance and emits a structured rate-exhaustion warning
 * once per window for log/Sentry alerting.
 */
const merchantDiscoveryWindows = new Map<
  string,
  { timestamps: number[]; alertedForWindowCutoff: number }
>();

function tryConsume(merchantId: string | undefined, now = Date.now()): boolean {
  const normalizedMerchantId = merchantId?.trim();
  if (!normalizedMerchantId) {
    return true;
  }

  const cutoff = now - MERCHANT_DISCOVERY_WINDOW_MS;
  const existing = merchantDiscoveryWindows.get(normalizedMerchantId);
  const activeTimestamps = (existing?.timestamps ?? []).filter(
    (timestamp) => timestamp > cutoff
  );

  if (activeTimestamps.length >= MAX_DISCOVERIES_PER_MERCHANT_WINDOW) {
    const oldestActive = activeTimestamps[0] ?? now;
    const alreadyAlerted =
      existing !== undefined && existing.alertedForWindowCutoff >= oldestActive;
    merchantDiscoveryWindows.set(normalizedMerchantId, {
      timestamps: activeTimestamps,
      alertedForWindowCutoff: alreadyAlerted
        ? existing.alertedForWindowCutoff
        : oldestActive,
    });
    if (!alreadyAlerted) {
      console.warn('GIGL schema probe per-instance budget exhausted', {
        merchantId: normalizedMerchantId,
        maxDiscoveriesPerWindow: MAX_DISCOVERIES_PER_MERCHANT_WINDOW,
        windowMs: MERCHANT_DISCOVERY_WINDOW_MS,
      });
    }
    return false;
  }

  if (
    !merchantDiscoveryWindows.has(normalizedMerchantId) &&
    merchantDiscoveryWindows.size >= MAX_TRACKED_MERCHANTS
  ) {
    const oldestMerchant = merchantDiscoveryWindows.keys().next().value;
    if (oldestMerchant !== undefined) {
      merchantDiscoveryWindows.delete(oldestMerchant);
    }
  }

  activeTimestamps.push(now);
  merchantDiscoveryWindows.set(normalizedMerchantId, {
    timestamps: activeTimestamps,
    alertedForWindowCutoff: existing?.alertedForWindowCutoff ?? 0,
  });
  return true;
}

function resetForTests(): void {
  merchantDiscoveryWindows.clear();
}

export const giglMerchantProbeBudget = {
  MAX_DISCOVERIES_PER_MERCHANT_WINDOW,
  MERCHANT_DISCOVERY_WINDOW_MS,
  resetForTests,
  tryConsume,
};
