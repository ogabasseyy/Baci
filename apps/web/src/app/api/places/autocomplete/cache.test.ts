import { beforeEach, describe, expect, it } from 'vitest';
import {
  buildAutocompleteCacheKey,
  clearPlacesAutocompleteCache,
  getCachedAutocomplete,
  setCachedAutocomplete,
} from './cache';

describe('places autocomplete server cache', () => {
  beforeEach(() => {
    clearPlacesAutocompleteCache();
  });

  it('normalizes casing and whitespace in cache keys', () => {
    expect(
      buildAutocompleteCacheKey('  Allen   Avenue ', 'NG', 'geoapify')
    ).toBe(buildAutocompleteCacheKey('allen avenue', 'ng', 'geoapify'));
  });

  it('returns cached predictions before TTL and expires after TTL', () => {
    const key = buildAutocompleteCacheKey('Lagos', 'ng', 'geoapify');
    const now = 1_000_000;
    const body = { predictions: [{ placeId: 'ChIJ1' }] };

    setCachedAutocomplete(key, body, now);

    expect(getCachedAutocomplete(key, now + 5 * 60 * 1000)).toEqual(body);
    expect(getCachedAutocomplete(key, now + 10 * 60 * 1000)).toBeNull();
  });

  it('does not cache empty prediction lists', () => {
    const key = buildAutocompleteCacheKey('nowhere', 'ng');
    setCachedAutocomplete(key, { predictions: [] }, 1_000);

    expect(getCachedAutocomplete(key, 1_001)).toBeNull();
  });
});
