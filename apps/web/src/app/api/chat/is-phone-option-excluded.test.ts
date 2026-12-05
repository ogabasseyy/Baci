import { expect, it } from 'vitest';
import { isPhoneOptionExcluded } from './is-phone-option-excluded';

it.each([
  ['I want no ', true],
  ['I would avoid a ', true],
  ['but not in ', true],
  ['I don’t want the ', true],
  ['I want one ', false],
  ['no problem, show me a ', false],
])('detects the exclusion immediately before an option in %s', (prefix, excluded) => {
  expect(isPhoneOptionExcluded(prefix)).toBe(excluded);
});
