import { expect, it } from 'vitest';
import { shouldDeferPhoneIntent } from './should-defer-phone-intent';

it.each([
  ['How much is that phone?', false, false],
  ['Is the blue shirt available?', false, true],
  ['How much is the iPhone 15?', true, false],
  ['Is there a replacement battery for the iPhone 15?', true, true],
])('routes %s to the relevant responder', (text, named, expected) => {
  expect(shouldDeferPhoneIntent(text, named)).toBe(expected);
});
