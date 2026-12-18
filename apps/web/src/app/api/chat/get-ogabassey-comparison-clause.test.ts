import { expect, it } from 'vitest';
import { getOgabasseyComparisonClause } from './get-ogabassey-comparison-clause';
import { matchOgabasseyPhoneModels } from './match-ogabassey-phone-models';

it.each([
  'with',
  'versus',
  'and',
  ',',
])('keeps the budget commas inside each clause around %s', (separator) => {
  const first = 'Compare iPhone 11 under ₦300,000';
  const second = 'Galaxy S22 Ultra under ₦600,000';
  const text = [first, separator, second].join(' ');
  const mentions = matchOgabasseyPhoneModels(text);
  expect(getOgabasseyComparisonClause(text, mentions, 0).trim()).toBe(first);
  expect(getOgabasseyComparisonClause(text, mentions, 1).trim()).toBe(
    [separator, second].join(' ')
  );
});
