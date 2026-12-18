/**
 * Shared verdict cache for the PiggyVest primary capability probe.
 *
 * Extracted so the synchronous merchant gate can observe a server-confirmed
 * verdict without importing the async probe (which would create a module
 * cycle). Only a positively observed `true` expands primary routing; every
 * other state fails closed to the pilot allowlist.
 *
 * A positive verdict is retained until the cache is explicitly cleared,
 * an authoritative NOT_READY rolls it back (see
 * rollbackObservedCapabilityOnNotReady), or the app restarts (verdicts
 * are merchant-scoped, so account switches do not invalidate them):
 * expiring it would silently reroute the next financial action through
 * legacy while the UI still promises primary. That direction is
 * fail-safe — a stale `true` produces one server 503, and every mutation
 * path falls back to the working legacy flow on NOT_READY. A negative
 * verdict expires after 60s so newly-ready merchants are picked up.
 */
export const NEGATIVE_CAPABILITY_TTL_MS = 60_000;
const capabilityCache = new Map<
  string,
  { available: boolean; observedAt: number }
>();

export function readObservedPiggyvestPrimaryCapability(
  merchantId: string
): boolean | null {
  const cached = capabilityCache.get(merchantId);
  if (!cached) return null;
  if (
    !cached.available &&
    Date.now() - cached.observedAt >= NEGATIVE_CAPABILITY_TTL_MS
  )
    return null;
  return cached.available;
}

/**
 * True when the last answer for this merchant was a ruling-out, even once it
 * has expired: until a positive verdict replaces it, the wallet keeps the
 * PiggyVest balance suppressed, so money actions must not assume PiggyVest.
 */
export function wasPiggyvestLastRuledOut(merchantId: string): boolean {
  return capabilityCache.get(merchantId)?.available === false;
}

/** The negative TTL permits another probe. Setup still waits for a positive verdict. */
export function isPiggyvestSetupBlocked(
  merchantId: string | undefined,
  verdict: boolean | null
): boolean {
  return (
    !merchantId ||
    verdict === false ||
    (verdict === null && wasPiggyvestLastRuledOut(merchantId))
  );
}

/**
 * Milliseconds until a cached ruling-out expires, or null when there is no
 * current negative verdict. Lets a screen re-render exactly at expiry.
 */
export function msUntilNegativeCapabilityExpires(
  merchantId: string
): number | null {
  const cached = capabilityCache.get(merchantId);
  if (!cached || cached.available) return null;
  const remaining =
    NEGATIVE_CAPABILITY_TTL_MS - (Date.now() - cached.observedAt);
  return remaining > 0 ? remaining : null;
}

// Version + listeners so render-time readers re-render on any cache write,
// including a rollback from a mounted funding flow (Codex).
let cacheVersion = 0;
const listeners = new Set<() => void>();
function notifyCacheChanged() {
  cacheVersion += 1;
  for (const listener of listeners) listener();
}

export function subscribeCapabilityCache(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getCapabilityCacheVersion(): number {
  return cacheVersion;
}

export function observePiggyvestPrimaryCapability(
  merchantId: string,
  available: boolean
) {
  capabilityCache.set(merchantId, { available, observedAt: Date.now() });
  notifyCacheChanged();
}

export function clearObservedPiggyvestPrimaryCapability() {
  capabilityCache.clear();
  notifyCacheChanged();
}
