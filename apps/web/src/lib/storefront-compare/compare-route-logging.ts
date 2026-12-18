const CURATED_COMPARE_POLICY_DOC =
  'docs/superpowers/plans/2026-06-07-ogabassey-shared-comparison-spec-matrix.md';

export function logCompareRouteMiss(details: {
  merchantSlug: string;
  categorySlug: string;
  comparisonSlug: string;
  reason: string;
  canonicalSlug?: string;
}) {
  console.warn('COMPARE_ROUTE_404', {
    ...details,
    policy: CURATED_COMPARE_POLICY_DOC,
  });
}

export function logNonCuratedCompareFallback(details: {
  merchantSlug: string;
  categorySlug: string;
  comparisonSlug: string;
  canonicalSlug: string;
}) {
  console.warn('COMPARE_NON_CURATED_FALLBACK', {
    ...details,
    policy: CURATED_COMPARE_POLICY_DOC,
  });
}
