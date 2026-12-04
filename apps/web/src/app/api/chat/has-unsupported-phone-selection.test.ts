import { expect, it } from 'vitest';
import { hasUnsupportedPhoneSelection } from './has-unsupported-phone-selection';

it.each([
  ['Do you have an unlocked iPhone 15?', true],
  ['Compare a refurbished iPhone 16', true],
  ['Is iPhone 16 in stock or not?', false],
  ['Is iPhone 16 in stock, but not in blue?', true],
  ['Do you have a used iPhone 16?', false],
] as const)('identifies unsupported configuration language in %s', (text, unsupported) => {
  expect(hasUnsupportedPhoneSelection(text)).toBe(unsupported);
});

it('distinguishes a SIM capability question from a request for a SIM configuration', () => {
  expect(
    hasUnsupportedPhoneSelection('iPhone 16 dual SIM', 'SIM and eSIM support')
  ).toBe(true);
  expect(
    hasUnsupportedPhoneSelection(
      'Does iPhone 16 support eSIM?',
      'SIM and eSIM support'
    )
  ).toBe(false);
});
