import { expect, it } from 'vitest';
import { hasExternalPhoneCapacity } from './has-external-phone-capacity';

it.each([
  ['Does iPhone 15 support a 1TB microSD card?', true],
  ['Can the 128GB model record a 2GB file?', true],
  ['Is the 128GB model in stock?', false],
])('detects external capacities in %s', (text, expected) => {
  expect(hasExternalPhoneCapacity(text)).toBe(expected);
});
