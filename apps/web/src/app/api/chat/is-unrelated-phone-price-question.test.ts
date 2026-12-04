import { expect, it } from 'vitest';
import { isUnrelatedPhonePriceQuestion } from './is-unrelated-phone-price-question';

it.each([
  ['How much is rent?', true],
  ['How much does food cost?', true],
  ['How much is this apartment?', true],
  ['How much is that one?', false],
  ['Price of a visa?', true],
  ['How much?', false],
  ['How much is it?', false],
  ['How much is the 128GB one?', false],
  ['Price for the used phone?', false],
  ['How much is the first one?', false],
])('detects an unrelated price question in %s', (text, expected) => {
  expect(isUnrelatedPhonePriceQuestion(text)).toBe(expected);
});
