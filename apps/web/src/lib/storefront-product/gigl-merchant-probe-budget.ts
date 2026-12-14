const MAX_DISCOVERIES_PER_MERCHANT_WINDOW = 4;
const MERCHANT_DISCOVERY_WINDOW_MS = 10 * 60_000;
const MAX_TRACKED_MERCHANTS = 512;

const merchantDiscoveryTimestamps = new Map<string, number[]>();

function tryConsume(merchantId: string | undefined, now = Date.now()): boolean {
  const normalizedMerchantId = merchantId?.trim();
  if (!normalizedMerchantId) {
    return true;
  }

  const cutoff = now - MERCHANT_DISCOVERY_WINDOW_MS;
  const existing = merchantDiscoveryTimestamps.get(normalizedMerchantId) ?? [];
  const activeWindowTimestamps = existing.filter(
    (timestamp) => timestamp > cutoff
  );

  if (activeWindowTimestamps.length >= MAX_DISCOVERIES_PER_MERCHANT_WINDOW) {
    merchantDiscoveryTimestamps.set(
      normalizedMerchantId,
      activeWindowTimestamps
    );
    return false;
  }

  if (
    !merchantDiscoveryTimestamps.has(normalizedMerchantId) &&
    merchantDiscoveryTimestamps.size >= MAX_TRACKED_MERCHANTS
  ) {
    const oldestMerchant = merchantDiscoveryTimestamps.keys().next().value;
    if (oldestMerchant !== undefined) {
      merchantDiscoveryTimestamps.delete(oldestMerchant);
    }
  }

  activeWindowTimestamps.push(now);
  merchantDiscoveryTimestamps.set(normalizedMerchantId, activeWindowTimestamps);
  return true;
}

function resetForTests(): void {
  merchantDiscoveryTimestamps.clear();
}

export const giglMerchantProbeBudget = {
  MAX_DISCOVERIES_PER_MERCHANT_WINDOW,
  MERCHANT_DISCOVERY_WINDOW_MS,
  resetForTests,
  tryConsume,
};
