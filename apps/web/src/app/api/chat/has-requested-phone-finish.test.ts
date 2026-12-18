import { expect, it } from 'vitest';
import { hasRequestedPhoneFinish } from './has-requested-phone-finish';

it.each([
  ['iPhone 15 in Frosted-Coral', 'frosted coral', true],
  ['iPhone 15 in Ice Grey', 'ice gray', true],
  [
    'I like Frosted Coral wallpaper. Is iPhone 15 available?',
    'frosted coral',
    false,
  ],
  ['iPhone 15 in Ultramarine', 'marine', false],
])('recognizes the requested finish in %s', (text, finish, requested) => {
  expect(hasRequestedPhoneFinish(text, finish)).toBe(requested);
});
