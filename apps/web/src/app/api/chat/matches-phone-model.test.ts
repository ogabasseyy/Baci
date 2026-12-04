import { expect, it } from 'vitest';
import { matchesPhoneModel } from './matches-phone-model';

it.each([
  ['galaxy a16 5g', 'galaxy a16', true],
  ['galaxy a16 lte', 'galaxy a16 5g', false],
  ['iphone se 2020', 'iphone se', true],
  ['iphone se 2020', 'iphone se 2022', false],
])('matches listing %s to request %s', (listing, requested, expected) => {
  expect(matchesPhoneModel(listing, requested)).toBe(expected);
});
