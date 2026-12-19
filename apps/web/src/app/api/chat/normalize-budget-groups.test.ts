import { expect, it } from 'vitest';
import {
  normalizeBudgetGroups,
  numericFeature,
} from './normalize-budget-groups';

it.each([
  ' ',
  '\u202f',
  '\u00a0',
])('preserves offsets and a detached specification after %j', (gap) => {
  const original = `under 400${gap}000 128 GB`;
  const normalized = normalizeBudgetGroups(original, [
    { start: 0, phrase: 'under' },
  ]);
  expect(normalized).toBe('under 400,000 128 GB');
  expect(normalized.length).toBe(original.length);
});
it('leaves a number outside an identified amount intact', () => {
  expect(normalizeBudgetGroups('reference 123 456', [])).toBe(
    'reference 123 456'
  );
  expect(numericFeature('128', 'GB')).toBe(true);
  expect(numericFeature('000', '128GB')).toBe(false);
});
