import { expect, it } from 'vitest';
import { isPhoneBuyingAdvice } from './is-phone-buying-advice';

it.each([
  ['What red flags should I look out for?', true],
  ['Any pros and cons of choosing a used iPhone?', true],
  ['Do you have this phone in red?', false],
  ['Does an iPhone charge wirelessly?', false],
])('recognizes a buying advice topic in %s', (question, expected) => {
  expect(isPhoneBuyingAdvice(question)).toBe(expected);
});
