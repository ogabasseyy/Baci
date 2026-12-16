import { AsyncLocalStorage } from 'node:async_hooks';

const MAX_WARMED_BENCHMARK_ENTRIES = 256;
const MAX_DEFERRED_BENCHMARK_MARKERS = 256;
const WARMED_POSITIVE_TTL_MS = 60 * 60_000;
const WARMED_EMPTY_TTL_MS = 3 * 60_000;
export const WARMED_BUDGET_DEFERRED_TTL_MS = 10_000;
const DEFERRED_MARKER_EXPIRY_MS = 30_000;

interface BudgetDeferralStore {
  budgetDeferred: boolean;
}

const budgetDeferralStorage = new AsyncLocalStorage<BudgetDeferralStore>();

const warmedBenchmarkCache = new Map<
  string,
  { expiresAt: number; value: unknown }
>();

const deferredBenchmarkMarkers = new Map<string, number>();
const localMerchantEvictionEpoch = new Map<string, number>();

export function clearWarmedBenchmarkCache(): void {
  warmedBenchmarkCache.clear();
  deferredBenchmarkMarkers.clear();
  localMerchantEvictionEpoch.clear();
}

export function readLocalMerchantEvictionEpoch(scope: string): number {
  return scope ? (localMerchantEvictionEpoch.get(scope) ?? 0) : 0;
}

export function evictWarmedMerchantBenchmarks(merchantId: string): void {
  const normalized = merchantId.trim();
  if (normalized) {
    localMerchantEvictionEpoch.set(
      normalized,
      (localMerchantEvictionEpoch.get(normalized) ?? 0) + 1
    );
  }
  const prefix = `${merchantId}|`;
  for (const key of warmedBenchmarkCache.keys()) {
    if (key.startsWith(prefix)) warmedBenchmarkCache.delete(key);
  }
  for (const key of deferredBenchmarkMarkers.keys()) {
    if (key.startsWith(prefix)) deferredBenchmarkMarkers.delete(key);
  }
}

export function readWarmedBenchmark<T>(
  key: string
): { hit: true; value: T } | null {
  const entry = warmedBenchmarkCache.get(key);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt) {
    warmedBenchmarkCache.delete(key);
    return null;
  }
  return { hit: true, value: entry.value as T };
}

export function storeWarmedBenchmark<T>(
  key: string,
  value: T,
  overrideTtlMs?: number
): void {
  const isEmpty = Array.isArray(value) && value.length === 0;
  const ttlMs =
    overrideTtlMs ?? (isEmpty ? WARMED_EMPTY_TTL_MS : WARMED_POSITIVE_TTL_MS);
  if (
    !warmedBenchmarkCache.has(key) &&
    warmedBenchmarkCache.size >= MAX_WARMED_BENCHMARK_ENTRIES
  ) {
    const oldestKey = warmedBenchmarkCache.keys().next().value;
    if (oldestKey !== undefined) warmedBenchmarkCache.delete(oldestKey);
  }
  warmedBenchmarkCache.set(key, { expiresAt: Date.now() + ttlMs, value });
}

function pruneExpiredDeferredMarkers(now: number): void {
  for (const [key, expiresAt] of deferredBenchmarkMarkers) {
    if (now >= expiresAt) deferredBenchmarkMarkers.delete(key);
  }
}

/**
 * Records a probe-budget deferral in both `AsyncLocalStorage` and an in-process
 * `benchmarkKey` marker before throwing across Next.js's `'use cache'` React
 * Flight boundary, which strips custom Error prototypes and obfuscates messages
 * in production builds.
 */
export function markBenchmarkBudgetDeferred(benchmarkKey: string): void {
  const store = budgetDeferralStorage.getStore();
  if (store) {
    store.budgetDeferred = true;
  }
  const normalizedKey = benchmarkKey.trim();
  if (!normalizedKey) return;
  const now = Date.now();
  pruneExpiredDeferredMarkers(now);
  if (
    !deferredBenchmarkMarkers.has(normalizedKey) &&
    deferredBenchmarkMarkers.size >= MAX_DEFERRED_BENCHMARK_MARKERS
  ) {
    const oldestKey = deferredBenchmarkMarkers.keys().next().value;
    if (oldestKey !== undefined) deferredBenchmarkMarkers.delete(oldestKey);
  }
  deferredBenchmarkMarkers.set(normalizedKey, now + DEFERRED_MARKER_EXPIRY_MS);
}

export function consumeBenchmarkBudgetDeferred(benchmarkKey: string): boolean {
  const normalizedKey = benchmarkKey.trim();
  if (!normalizedKey) return false;
  const expiresAt = deferredBenchmarkMarkers.get(normalizedKey);
  if (expiresAt === undefined) return false;
  deferredBenchmarkMarkers.delete(normalizedKey);
  return Date.now() < expiresAt;
}

export async function runWithBudgetDeferralTracking<T>(
  benchmarkKey: string,
  runner: () => Promise<T>
): Promise<{ value: T } | { budgetDeferred: true; error: unknown }> {
  const normalizedKey = benchmarkKey.trim();
  if (normalizedKey) {
    deferredBenchmarkMarkers.delete(normalizedKey);
  }
  const store: BudgetDeferralStore = { budgetDeferred: false };
  try {
    const value = await budgetDeferralStorage.run(store, runner);
    consumeBenchmarkBudgetDeferred(benchmarkKey);
    return { value };
  } catch (error) {
    const markerConsumed = consumeBenchmarkBudgetDeferred(benchmarkKey);
    if (store.budgetDeferred || markerConsumed) {
      return { budgetDeferred: true, error };
    }
    throw error;
  }
}
