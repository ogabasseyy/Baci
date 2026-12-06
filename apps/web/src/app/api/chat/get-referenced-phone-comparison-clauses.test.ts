import { expect, it } from 'vitest';
import { getReferencedPhoneComparisonClauses } from './get-referenced-phone-comparison-clauses';

it.each([
  'Compare the second one with a black Galaxy S24',
  'Compare a black Galaxy S24 with the second one',
])('returns the catalog reference first for %s', (text) => {
  const clauses = getReferencedPhoneComparisonClauses(text);
  expect(clauses?.[0]).toContain('second one');
  expect(clauses?.[1]).toContain('black Galaxy S24');
});

it('leaves phone compatibility questions outside comparison scoping', () => {
  expect(
    getReferencedPhoneComparisonClauses('Does it work with Galaxy S24?')
  ).toBeUndefined();
});
