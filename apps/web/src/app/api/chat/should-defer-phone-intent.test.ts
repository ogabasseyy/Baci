import { expect, it } from 'vitest';
import { shouldDeferPhoneIntent } from './should-defer-phone-intent';

it.each([
  ['How much is that phone?', false, false],
  ['Is the blue shirt available?', false, true],
  ['How much is the iPhone 15?', true, false],
  ['Is there a replacement battery for the iPhone 15?', true, true],
  ['iPhone 15 battery price', true, true],
  ['iPhone 15 screen price', true, true],
  ['How much is an iPhone 15 screen?', true, true],
  ['Is the iPhone 15 display in stock?', true, true],
  ['iPhone 15 battery life', true, false],
  ['What are the iPhone 15 screen specs?', true, false],
  ['How much better is the iPhone 15 battery?', true, false],
  ['Show me Samsung Galaxy J7', false, true],
])('routes %s to the relevant responder', (text, named, expected) => {
  expect(shouldDeferPhoneIntent(text, named)).toBe(expected);
});

it('leaves an iPhone cover to the accessory responder', () => {
  expect(shouldDeferPhoneIntent('Do you have an iPhone 15 cover?', true)).toBe(
    true
  );
});
