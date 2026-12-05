import { expect, it } from 'vitest';
import { hasUnsupportedPhoneSelection } from './has-unsupported-phone-selection';
import { parsePhoneOptions } from './ogabassey-phone-options';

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

it.each([
  'Show me an iPhone 15 with at least 256GB',
  'Do you stock a used iPhone 15 with up to 256 GB?',
  'An iPhone 15 with between 128 GB and 512 GB storage',
  'iPhone 15 with 128GB to 512GB storage',
  'iPhone 15 with 256GB or more',
  'Show me an iPhone 15 with 128GB or larger',
  'iPhone 15 128GB or greater',
  'iPhone 15 with storage larger than 128 GB',
  'iPhone 15 512GB or smaller',
  'iPhone 15 128GB or bigger',
  'iPhone 15 256GB+',
])('keeps a storage threshold from becoming an exact choice: %s', (text) => {
  expect(parsePhoneOptions(text).storage).toEqual([]);
  expect(hasUnsupportedPhoneSelection(text)).toBe(true);
});

it('retains an explicit capacity next to a hyphenated model number', () => {
  const text = 'iPhone 15-256GB';
  expect(parsePhoneOptions(text).storage).toEqual([256]);
  expect(hasUnsupportedPhoneSelection(text)).toBe(false);
});
