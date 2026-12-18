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
  ['How is the camera on Oppo A58?', false, true],
  ['How long does the OnePlus Nord 4 battery last?', false, true],
  ['Compare the cameras on iPhone 15 and Oppo A58', true, true],
  ['How is the camera on S10+?', false, true],
  ['Does S24 have a good camera?', false, true],
  ['Compare iPhone 15 and A15', true, true],
  ['How fast is the A15 Bionic chip in iPhone 13?', true, false],
  ['Compare Samsung Galaxy A15 and S22 Ultra', true, false],
  ['How is the camera on that phone?', false, false],
])('routes %s to the relevant responder', (text, named, expected) => {
  expect(shouldDeferPhoneIntent(text, named)).toBe(expected);
});

it('leaves an iPhone cover to the accessory responder', () => {
  expect(shouldDeferPhoneIntent('Do you have an iPhone 15 cover?', true)).toBe(
    true
  );
});
it('uses a resolved model reference for a configuration and keeps independent product guards', () => {
  expect(
    shouldDeferPhoneIntent(
      'Can I get yellow with 256GB used instead?',
      false,
      true
    )
  ).toBe(false);
  expect(
    shouldDeferPhoneIntent('Can I get a yellow iPhone 15 case?', false, true)
  ).toBe(true);
  expect(shouldDeferPhoneIntent('How much is an Oppo A58?', false, true)).toBe(
    true
  );
});
