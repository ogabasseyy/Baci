/**
 * Retired-slug (storefront URL) resolution for the edge proxy.
 *
 * When a merchant renames their storefront URL, the old slug is recorded in
 * `merchant_slug_aliases` (see 20260707074000_merchant_slug_rename_flow.sql) so
 * the old subdomain can 301 to the current one and existing links survive.
 *
 * This mirrors domain-cache-simple.ts: an in-memory TTL cache backed by a
 * read-only ANON DB lookup. It is public routing data (the table grants anon
 * SELECT on old_slug + merchant_id; merchants is anon-readable), so a static
 * anon client is sufficient — and REQUIRED, because this helper is also called
 * from user-facing API routes (storefront/social auth), where the service-role
 * client is forbidden ("never use service-role for user-facing operations").
 *
 * Two separate caches, on purpose:
 *   1. The alias MAPPING (old_slug -> merchant's current slug, or null when the
 *      slug is not a retired alias). This is stable — it only changes when the
 *      merchant renames again — so positives are cached a while. Negatives
 *      ("not an alias") expire fast: a live storefront caches a negative for its
 *      own slug on every request, and that exact slug becomes a retired alias
 *      the instant the merchant renames, so a long negative TTL would make the
 *      just-retired subdomain 404 instead of 301 for the whole window.
 *   2. Slug LIVENESS (is this slug currently a real merchant's slug?). A live
 *      merchant must always win over a retired alias, so every resolve re-checks
 *      liveness — even on a mapping cache HIT. Without that, a merchant renaming
 *      BACK to a retired slug (which makes the old slug live again) would keep
 *      301ing the now-live slug away for up to POSITIVE_TTL — a redirect loop
 *      (old -> new -> old). Liveness is cached only briefly (LIVENESS_TTL) so
 *      that loop window is bounded to seconds while bot floods on retired URLs
 *      are still absorbed. Edge Config is skipped (nothing syncs aliases there).
 */

import { createAnonClient } from '@/lib/supabase/anon';
import { createBackgroundRefresher } from './background-refresh';
import { summarizeSlugLookupError } from './sanitize-slug-cache-error';
import { SingleFlight } from './single-flight';
import { invalidateSlugLiveness, isSlugLive } from './slug-liveness-cache';

interface AliasMappingEntry {
  currentSlug: string | null;
  timestamp: number;
  /** A failed lookup recorded as "not an alias": never served past its TTL. */
  failed?: boolean;
}

/** A lenient lookup that could not reach or read the alias table. */
const LOOKUP_FAILED = Symbol('alias lookup failed');

// old_slug -> merchant's current slug (or null when not a retired alias).
const aliasMappingCache = new Map<string, AliasMappingEntry>();
let invalidationEpoch = 0;
const refreshInBackground = createBackgroundRefresher('Slug Alias Cache');
// Concurrent lenient misses for one slug share a read. The epoch is in the
// key so a request arriving after a rename never joins a read from before it.
const lenientLoads = new SingleFlight<string | null>();

// Confirmed alias -> current slug is stable; cache it a while.
const POSITIVE_TTL = 120_000; // 2 minutes
// "Not an alias" must expire quickly so a fresh rename starts redirecting fast.
const NEGATIVE_TTL = 30_000; // 30 seconds
// An expired "not an alias" answer is still served, while it is re-checked in
// the background, until it is this old. Every live storefront request asks
// this question, so without it one request per instance pays a database round
// trip (56-122 ms measured) every NEGATIVE_TTL. The cost: after a rename, each
// instance answers one more request from the old "not an alias" entry before
// its redirect starts. Redirect targets (positives) are never served expired.
const NEGATIVE_STALE_LIMIT = 300_000; // 5 minutes
const MAX_CACHE_SIZE = 1000;

/**
 * Drop this instance's cached alias/liveness entries for a slug. A live
 * storefront caches a NEGATIVE ("not an alias") mapping entry for its own slug on
 * every request; when that slug is retired by a rename, the negative entry would
 * otherwise keep the just-retired host from 301ing for up to NEGATIVE_TTL. The
 * rename flow calls this for both the old and new slug so the redirect starts
 * immediately on the serving instance (other instances are bounded by the short
 * negative TTL).
 */
export function invalidateAliasCacheForSlug(slug: string): void {
  // An alias read already in flight predates this rename: its result must
  // not be written back over the cleared entries.
  invalidationEpoch += 1;
  aliasMappingCache.delete(slug);
  invalidateSlugLiveness(slug);
  // Also drop mapping entries whose cached CURRENT-slug value IS this slug. On a
  // repeat rename (X->Y then Y->Z), an older alias cached as `oldAlias -> Y` now
  // points at a retired slug; left stale it would fail the custom-domain
  // `aliasCurrentSlug === domainMerchantSlug` check and stop redirecting.
  for (const [key, entry] of aliasMappingCache) {
    if (entry.currentSlug === slug) {
      aliasMappingCache.delete(key);
    }
  }
}

/**
 * Given a slug pulled off an incoming `*.usebaci.com` subdomain (or a
 * root-domain path prefix), return the merchant's CURRENT slug when that slug is
 * a retired alias (the store was renamed), otherwise null. Callers 301 to the
 * current slug when the returned value differs from the requested one.
 *
 * A live merchant ALWAYS wins over a retired alias: even on a mapping cache hit,
 * this re-checks whether `oldSlug` is itself a live merchant now (rename-back /
 * reclaim) and returns null if so, so it never 301s away from a real store.
 */
export async function getCurrentSlugForAlias(
  oldSlug: string
): Promise<string | null> {
  const currentSlug = await resolveAliasMapping(oldSlug);
  if (!currentSlug) {
    return null;
  }

  // Re-run on EVERY resolve (hit or miss). See the LIVENESS_TTL note above.
  if (await isSlugLive(oldSlug)) {
    return null;
  }

  return currentSlug;
}

/**
 * Strict variant for API routes that must distinguish "no alias"
 * (null) from "alias lookup failed" (throws). The proxy-facing
 * default stays null-on-error — a failed lookup must not 500 the
 * storefront — but routes map the throw to a retryable 5xx so a
 * transient alias-DB blip doesn't present as a permanent 404 (which
 * polling clients treat as terminal and never retry).
 */
export async function getCurrentSlugForAliasStrict(
  oldSlug: string
): Promise<string | null> {
  const currentSlug = await resolveAliasMapping(oldSlug, true);
  if (!currentSlug) {
    return null;
  }

  if (await isSlugLive(oldSlug, true)) {
    return null;
  }

  return currentSlug;
}

function resolveAliasMapping(
  oldSlug: string,
  strict = false
): Promise<string | null> {
  // Strict callers bypass the cache read: a cached negative may have
  // been produced by a failed LENIENT lookup (indistinguishable from
  // a genuine miss), and trusting it would collapse a transient
  // outage into a permanent 404/400 downstream. Strict paths only run
  // on merchant misses, so the extra fetch is rare; the genuine
  // result is still written back for lenient callers below.
  if (!strict) {
    const cached = aliasMappingCache.get(oldSlug);
    if (cached) {
      const age = Date.now() - cached.timestamp;
      const ttl = cached.currentSlug === null ? NEGATIVE_TTL : POSITIVE_TTL;
      if (age < ttl) return Promise.resolve(cached.currentSlug);
      if (
        cached.currentSlug === null &&
        !cached.failed &&
        age < NEGATIVE_STALE_LIMIT
      ) {
        // Captured now, not when the refresh starts: a rename that lands
        // in between must stop this refresh writing its answer back.
        const epoch = invalidationEpoch;
        // Keyed with the epoch, as lenientLoads is: after any rename the next
        // request starts its own re-check instead of joining a discarded one.
        refreshInBackground(`${oldSlug}:${epoch}`, () =>
          // Already overtaken by a rename: skip the wasted database read.
          epoch === invalidationEpoch
            ? loadAliasMapping(oldSlug, false, epoch, true)
            : Promise.resolve(null)
        );
        return Promise.resolve(null);
      }
    }
  }
  const epoch = invalidationEpoch;
  if (strict) return loadAliasMapping(oldSlug, true, epoch);
  return lenientLoads.run(`${oldSlug}:${epoch}`, () =>
    loadAliasMapping(oldSlug, false, epoch)
  );
}

async function loadAliasMapping(
  oldSlug: string,
  strict: boolean,
  epoch: number,
  keepEntryOnFailure = false
): Promise<string | null> {
  // Strict failures throw before reaching the cache write, so a
  // transient blip is never cached as a negative.
  const result = await fetchAliasMapping(oldSlug, strict);
  const failed = result === LOOKUP_FAILED;
  const currentSlug = result === LOOKUP_FAILED ? null : result;
  // A background re-check that could not reach the database leaves the
  // entry it was refreshing alone: that answer stays usable up to the stale
  // limit and the next request retries, instead of every request waiting.
  if (epoch === invalidationEpoch && !(failed && keepEntryOnFailure)) {
    evictIfFull(aliasMappingCache);
    aliasMappingCache.set(oldSlug, {
      currentSlug,
      timestamp: Date.now(),
      ...(failed ? { failed } : {}),
    });
  }
  return currentSlug;
}

async function fetchAliasMapping(
  oldSlug: string,
  strict = false
): Promise<string | null | typeof LOOKUP_FAILED> {
  let result: { data: unknown; error: unknown };
  try {
    const supabase = createAnonClient();

    result = await supabase
      .from('merchant_slug_aliases')
      .select('merchants!inner(slug)')
      .eq('old_slug', oldSlug)
      .limit(1)
      .maybeSingle();
  } catch (err) {
    console.error('[Slug Alias Cache] Error resolving alias', {
      oldSlug,
      error: summarizeSlugLookupError(err),
    });
    if (strict) {
      throw err;
    }
    return LOOKUP_FAILED;
  }

  // Strict throws stay outside the try so the catch above doesn't log
  // them a second time.
  if (result.error) {
    return handleAliasMappingError(oldSlug, result.error, strict);
  }

  const alias = result.data as { merchants: unknown } | null;
  if (!alias) {
    return null;
  }

  const currentSlug =
    (alias.merchants as unknown as { slug: string }).slug ?? null;

  // Self-reference guard (NOT liveness): an alias row whose merchant still
  // carries the same slug is a no-op and must never produce a redirect.
  if (!currentSlug || currentSlug === oldSlug) {
    return null;
  }

  return currentSlug;
}

function handleAliasMappingError(
  oldSlug: string,
  error: unknown,
  strict: boolean
): typeof LOOKUP_FAILED {
  console.error('[Slug Alias Cache] Failed to resolve alias', {
    oldSlug,
    error: summarizeSlugLookupError(error),
  });
  if (strict) {
    throw new Error(
      `[Slug Alias Cache] alias lookup failed for slug: ${oldSlug}`
    );
  }
  return LOOKUP_FAILED;
}

// Simple FIFO eviction, matching domain-cache-simple.ts.
function evictIfFull<V>(cache: Map<string, V>): void {
  if (cache.size >= MAX_CACHE_SIZE) {
    const firstKey = cache.keys().next().value;
    if (firstKey) {
      cache.delete(firstKey);
    }
  }
}
