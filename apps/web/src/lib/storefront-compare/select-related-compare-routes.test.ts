import { expect, it } from 'vitest';
import { buildCanonicalProductCompareSlug } from './compare-slugs';
import { selectRelatedCompareRoutes } from './select-related-compare-routes';

it('selects only exact maintained neighbours including escaped product keys', () => {
  const escaped = buildCanonicalProductCompareSlug('acme-vs-pro', 'z');
  const paths = [
    'a-vs-phone',
    'a-vs-smartphone',
    'phone-pro-vs-z',
    escaped,
    'phone-vs-z',
  ];
  expect(selectRelatedCompareRoutes(paths, 'phone', 'acme-vs-pro')).toEqual([
    'a-vs-phone',
    escaped,
    'phone-vs-z',
  ]);
});

it('returns no links for an empty manifest', () => {
  expect(selectRelatedCompareRoutes([], 'a', 'b')).toEqual([]);
});
