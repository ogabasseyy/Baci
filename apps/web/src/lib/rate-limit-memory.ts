import { CHECKOUT_RATE_LIMITS } from './checkout-rate-limits';
import type { RateLimitConfig, RateLimitResult } from './rate-limit';

// ---------------------------------------------------------------------------
// In-memory fallback (when Redis is unavailable)
// ---------------------------------------------------------------------------

type Counter = { count: number; resetTime: number };
type CheckoutGroup = { counters: Map<string, Counter>; resetTime: number };

const memoryStore = new Map<string, Counter | CheckoutGroup>();
const MAX_STORE_SIZE = 10_000;
const PRUNE_BATCH_SIZE = 100;
const LAZY_CLEANUP_INTERVAL_MS = 5 * 60 * 1000;
let lastCleanupAt = Date.now();

function pruneStore(now: number): void {
  const intervalElapsed = now - lastCleanupAt >= LAZY_CLEANUP_INTERVAL_MS;
  if (memoryStore.size < MAX_STORE_SIZE && !intervalElapsed) return;
  lastCleanupAt = now;
  let pruned = 0;
  for (const [key, entry] of memoryStore) {
    if (now > entry.resetTime) {
      memoryStore.delete(key);
      pruned++;
      if (!intervalElapsed && pruned >= PRUNE_BATCH_SIZE) break;
    }
  }
}

export function checkMemoryRateLimit(
  identifier: string,
  pattern: string,
  config: RateLimitConfig
): RateLimitResult {
  // Only the fixed checkout allowlist shares a slot. Each operation keeps
  // its own window, and cleanup cannot remove a sibling with a live window.
  const checkout = Object.hasOwn(CHECKOUT_RATE_LIMITS, pattern);
  const key = checkout
    ? `checkout-network:${identifier}`
    : `${identifier}:${pattern}`;
  const now = Date.now();
  pruneStore(now);

  const slot = memoryStore.get(key);
  if (!slot && memoryStore.size >= MAX_STORE_SIZE) {
    // Fail closed for new keys when the fallback map is saturated with live
    // entries rather than evicting active rate-limit counters.
    return {
      allowed: false,
      limit: config.maxRequests,
      remaining: 0,
      resetTime: now + config.windowMs,
    };
  }
  let entry: Counter;
  if (checkout) {
    const group =
      slot && 'counters' in slot
        ? slot
        : {
            counters: new Map<string, Counter>(),
            resetTime: 0,
          };
    const existing = group.counters.get(pattern);
    entry =
      existing && now <= existing.resetTime
        ? existing
        : { count: 0, resetTime: now + config.windowMs };
    group.counters.set(pattern, entry);
    group.resetTime = Math.max(group.resetTime, entry.resetTime);
    memoryStore.set(key, group);
  } else {
    entry =
      slot && 'count' in slot && now <= slot.resetTime
        ? slot
        : { count: 0, resetTime: now + config.windowMs };
    memoryStore.set(key, entry);
  }
  entry.count++;

  const allowed = entry.count <= config.maxRequests;
  const remaining = Math.max(0, config.maxRequests - entry.count);

  return {
    allowed,
    limit: config.maxRequests,
    remaining,
    resetTime: entry.resetTime,
  };
}

// ---------------------------------------------------------------------------
// Cleanup (in-memory fallback only)
// ---------------------------------------------------------------------------

export function cleanupRateLimitStore(): void {
  const now = Date.now();
  lastCleanupAt = now;
  for (const [key, entry] of memoryStore.entries()) {
    if (now > entry.resetTime) {
      memoryStore.delete(key);
    }
  }
}

export function resetMemoryRateLimitStore(): void {
  memoryStore.clear();
  lastCleanupAt = Date.now();
}
