import { expect, it } from 'vitest';
import { isStandaloneNairaBudget } from './is-standalone-naira-budget';

it.each([
  ['₦500,000', true],
  ['500k naira', true],
  ['500,000 USD', false],
  ['Show me one under ₦500,000', false],
])('recognizes a currency-only naira budget in %s', (text, recognized) => {
  expect(isStandaloneNairaBudget(text)).toBe(recognized);
});
