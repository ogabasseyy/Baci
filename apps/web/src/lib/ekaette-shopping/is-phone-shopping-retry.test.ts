import { expect, it } from 'vitest';
import { isPhoneShoppingRetry } from './is-phone-shopping-retry';

it.each([
  ['Try again.', true],
  ['Please check again', true],
  ['Try a Galaxy instead', false],
])('recognizes a request to repeat the current check in %s', (text, retry) => {
  expect(isPhoneShoppingRetry(text)).toBe(retry);
});
