import { expect, it } from 'vitest';
import { matchesPhoneModel } from './matches-phone-model';

it.each([
  ['galaxy a16 5g', 'galaxy a16', true],
  ['galaxy a16 lte', 'galaxy a16 5g', false],
  ['tecno camon 30 5g', 'tecno camon 30', true],
  ['infinix note 40 pro 5g', 'infinix note 40 pro', true],
  ['infinix note 40 pro 5g', 'infinix note 40 pro 4g', false],
  ['redmi note 14 pro 4g', 'redmi note 14 pro', true],
  ['redmi note 14 pro', 'redmi note 14 pro 4g', false],
  ['iphone se 2020', 'iphone se', true],
  ['iphone se 2020', 'iphone se 2022', false],
])('matches listing %s to request %s', (listing, requested, expected) => {
  expect(matchesPhoneModel(listing, requested)).toBe(expected);
});
