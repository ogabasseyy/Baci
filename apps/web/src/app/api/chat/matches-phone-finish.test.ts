import { expect, it } from 'vitest';
import { matchesPhoneFinish } from './matches-phone-finish';

it.each([
  ['Black Titanium', 'black', true],
  ['Space Grey', 'gray', true],
  ['Ocean-Blue', 'blue', true],
  ['Black Titanium', 'Phantom Black', false],
  ['Rose Gold', 'rose gold', true],
  ['Midnight', 'black', false],
])('matches the catalog finish %s to %s', (finish, choice, match) => {
  expect(matchesPhoneFinish(finish, choice)).toBe(match);
});
