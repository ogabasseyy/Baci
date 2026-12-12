import { expect, it } from 'vitest';
import { isExternalPhoneCapacityAt } from './is-external-phone-capacity-at';

it.each([
  ['microSD cards up to ', '?', true],
  ['It supports ', ' SD cards', true],
  ['This phone has ', ' internal storage', false],
])('interprets capacity between %s and %s', (prior, after, expected) => {
  expect(isExternalPhoneCapacityAt(prior, after)).toBe(expected);
});
