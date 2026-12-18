import { expect, it } from 'vitest';
import { isPhoneOptionOnlyText } from './is-phone-option-only-text';

it.each([
  ['the    ', true],
  ['the   storage, please?', true],
  ['the phone', true],
  ['   with    ', true],
  ['a PS5? I want it in    .', false],
  ['a   shirt', false],
  ['the   one for Black Friday', false],
])('classifies a lookup subject after removing recognized options: %s', (text, expected) => {
  expect(isPhoneOptionOnlyText(text)).toBe(expected);
});
