import { expect, it } from 'vitest';
import { hasUnrecognizedHandset } from './has-unrecognized-handset';

it.each([
  ['How is the Oppo A58 camera?', true],
  ['How long does the OnePlus Nord 4 battery last?', true],
  ['Does the Moto G85 support eSIM?', true],
  ['How much is HMD Arc?', true],
  ['Do you have a Motorola Razr?', true],
  ['Do you have the Infinix Zero Flip?', false],
  ['Do you honor the warranty for the iPhone 15?', false],
  ['Compare the Pixel 8 Pro with a Vivo V30', true],
  ['How is the camera on Tecno Pop 9?', true],
  ['Compare Redmi Note 13 to Tecno Pop 9', true],
  ['How is the camera on Xiaomi 14 Ultra?', true],
  ['How is the camera on Redmi K80?', true],
  ['How is the camera on Redmi A3x?', false],
  ['How is the camera on Tecno Camon 30?', false],
  ['How is the Infinix Note 40 battery?', false],
  ['Does the Galaxy S24 have a good camera?', false],
  ['Tell me about the iPhone 15 camera.', false],
  ['How is the camera on that phone?', false],
] as const)('detects an unsupported named phone in %s', (text, expected) => {
  expect(hasUnrecognizedHandset(text)).toBe(expected);
});
