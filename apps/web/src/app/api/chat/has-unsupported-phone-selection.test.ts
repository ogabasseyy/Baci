import { expect, it } from 'vitest';
import { hasUnsupportedPhoneSelection } from './has-unsupported-phone-selection';

it.each([
  ['Do you have an unlocked iPhone 15?', true],
  ['Compare a refurbished iPhone 16', true],
  ['Is iPhone 16 in stock or not?', false],
  ['Is iPhone 15 not available?', false],
  ['Is the iPhone 15 not in stock?', false],
  ['Is iPhone 16 in stock, but not in blue?', true],
  ['Show me iPhone 15, not used', true],
  ['I do not want a used iPhone 15', true],
  ['I don’t want the blue iPhone 15', true],
  ['I want no used iPhone 15', true],
  ['I would avoid used iPhone 15 listings', true],
  ['What is battery health on the iPhone 15?', false],
  ['Show me an iPhone 15 with at least 90% battery health', true],
  ['Can you find me an iPhone 15 with battery health above 90%?', true],
  ['Do you have a used iPhone 16?', false],
  ['Show me a Grade A used iPhone 15', true],
  ['Is the iPhone 15 available in mint condition?', true],
  ['Show it again without a budget', false],
  ['Can the iPhone 15 charge without a cable?', false],
  ['Show me an iPhone 15 without scratches', true],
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
