import { expect, it } from 'vitest';
import { referencesPreviousComparison } from './references-previous-comparison';

it.each([
  ['Compare them again', true],
  ['Which of the two has better cameras?', true],
  ['Which one is this?', false],
  ['Compare iPhone 15 with Galaxy S24', false],
])('detects a reference to the previous comparison in %s', (text, expected) => {
  expect(referencesPreviousComparison(text)).toBe(expected);
});
