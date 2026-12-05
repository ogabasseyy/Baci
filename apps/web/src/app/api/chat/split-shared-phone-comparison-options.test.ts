import { expect, it } from 'vitest';
import { splitSharedPhoneComparisonOptions } from './split-shared-phone-comparison-options';

it('leaves the two named operands of compare both in place', () => {
  const question = 'Compare both the used iPhone 15 and the new Galaxy S24';
  expect(splitSharedPhoneComparisonOptions(question)).toEqual({
    scoped: question,
    shared: '',
  });
});

it.each([
  ['Compare both. Both must be used.', 'Both must be used'],
  ['Each needs 256GB', 'Each needs 256GB'],
  ['Both used and the first needs 128GB', 'Both used'],
])('keeps only the shared clause in %s', (question, shared) => {
  const result = splitSharedPhoneComparisonOptions(question);
  expect(result.shared).toBe(shared);
  expect(result.scoped).toBe(
    question.replace(shared, ' '.repeat(shared.length))
  );
});
