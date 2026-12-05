import { expect, it } from 'vitest';
import { hasSharedPhoneComparisonOptions } from './has-shared-phone-comparison-options';

it.each([
  ['Compare both the used iPhone 15 and the new Galaxy S24', false],
  ['Compare both. Both must be used.', true],
  ['Each needs 256GB', true],
])('detects preferences shared by both phones in %s', (question, shared) => {
  expect(hasSharedPhoneComparisonOptions(question)).toBe(shared);
});
