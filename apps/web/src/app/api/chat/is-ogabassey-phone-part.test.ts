import { expect, it } from 'vitest';
import { isOgabasseyPhonePart } from './is-ogabassey-phone-part';

it.each([
  ['iPhone 15 replacement screen', true],
  ['How much is a replacement battery for iPhone 15?', true],
  ['How good is the iPhone 15 battery for gaming?', false],
  ['Is the iPhone 15 screen OLED?', false],
  ['Does the iPhone 15 have an OLED display?', false],
  ['Can I order an iPhone 15 LCD screen?', true],
] as const)('identifies a parts request in %s', (text, expected) => {
  expect(isOgabasseyPhonePart(text)).toBe(expected);
});

it('distinguishes a part listing from a phone listing', () => {
  const model = 'iPhone 15';
  expect(isOgabasseyPhonePart(`${model} housing black`, model.length)).toBe(
    true
  );
  expect(isOgabasseyPhonePart(`${model} 128GB Black`, model.length)).toBe(
    false
  );
});
