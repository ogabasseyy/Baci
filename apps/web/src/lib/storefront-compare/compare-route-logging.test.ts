import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  logCompareRouteMiss,
  logNonCuratedCompareFallback,
} from './compare-route-logging';

const route = {
  merchantSlug: 'shop',
  categorySlug: 'audio',
  comparisonSlug: 'b-vs-a',
};
const policy =
  'docs/superpowers/plans/2026-06-07-ogabassey-shared-comparison-spec-matrix.md';

describe('comparison diagnostics', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('records a miss with its reason even before a canonical pair exists', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    logCompareRouteMiss({ ...route, reason: 'invalid_compare_slug' });
    expect(warn).toHaveBeenCalledExactlyOnceWith('COMPARE_ROUTE_404', {
      ...route,
      reason: 'invalid_compare_slug',
      policy,
    });
  });

  it('keeps a non-curated fallback distinct from the 404 count', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    logNonCuratedCompareFallback({ ...route, canonicalSlug: 'a-vs-b' });
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      'COMPARE_NON_CURATED_FALLBACK',
      {
        ...route,
        canonicalSlug: 'a-vs-b',
        policy,
      }
    );
  });
});
