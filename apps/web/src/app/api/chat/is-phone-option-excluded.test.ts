import { expect, it } from 'vitest';
import { isPhoneOptionExcluded } from './is-phone-option-excluded';

it.each([
  ['I want no ', true],
  ['I would avoid a ', true],
  ['but not in ', true],
  ['I don’t want the ', true],
  ["I don't want an iPhone 15 in ", true],
  ['Please avoid the Samsung Galaxy S22 Ultra with ', true],
  ['Oﬃce order: I don’t want the iPhone 15 in ', true],
  ["I don't want an iPhone 15. Show me a Galaxy S22 in ", false],
  ['I want one ', false],
  ['no problem, show me a ', false],
])('detects the exclusion that applies to an option in %s', (prefix, excluded) => {
  expect(isPhoneOptionExcluded(prefix)).toBe(excluded);
});
