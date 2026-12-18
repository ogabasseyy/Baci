const MAX_CACHE_ENTRIES = 500;
const CACHE_TTL_MS = 10 * 60 * 1000;

export interface CachedAutocompleteBody {
  predictions: unknown[];
}

interface CacheEntry {
  body: CachedAutocompleteBody;
  expiresAt: number;
}

const cache = new Map<string, CacheEntry>();

export function buildAutocompleteCacheKey(
  input: string,
  country?: string,
  fallback?: string
): string {
  const normalizedInput = input.trim().toLowerCase().replace(/\s+/g, ' ');
  const normalizedCountry = (country ?? '').trim().toLowerCase();
  const normalizedFallback = fallback === 'geoapify' ? 'geoapify' : '';
  return `${normalizedCountry}|${normalizedFallback}|${normalizedInput}`;
}

export function getCachedAutocomplete(
  key: string,
  now = Date.now()
): CachedAutocompleteBody | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= now) {
    cache.delete(key);
    return null;
  }
  // Refresh LRU order
  cache.delete(key);
  cache.set(key, entry);
  return entry.body;
}

export function setCachedAutocomplete(
  key: string,
  body: CachedAutocompleteBody,
  now = Date.now()
): void {
  if (!body.predictions.length) return;

  if (cache.has(key)) {
    cache.delete(key);
  } else if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) {
      cache.delete(oldestKey);
    }
  }

  cache.set(key, {
    body,
    expiresAt: now + CACHE_TTL_MS,
  });
}

export function clearPlacesAutocompleteCache(): void {
  cache.clear();
}
