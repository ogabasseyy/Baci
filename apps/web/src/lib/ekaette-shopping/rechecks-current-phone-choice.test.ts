import { expect, it } from 'vitest';
import { rechecksCurrentPhoneChoice } from './rechecks-current-phone-choice';

it.each([
  ['How much is the second one?', true],
  ['Is it in stock?', true],
  ['How much is that in 128GB?', true],
  ['Do you have that in 128GB?', true],
  ['Do you have that in any color?', true],
  ['Do you have that in any storage?', true],
  ['Do you have that in any condition?', true],
  ['Do you have that in 128GB or 256GB, please?', true],
  ['Do you have that in 128GB, and is its camera and battery good?', false],
  ['The first one, is the 128GB with a charger in stock?', false],
  ['The first one, is the 128GB in stock?', true],
  ['The first one is the 128GB in stock?', true],
  ['The first one is the 128GB in stock and can you deliver to Lagos?', false],
  ['Do you have that external drive in 128GB?', false],
  ['Do you have that in a bundle with a red case?', false],
  ['Do you have that in 128GB and can you deliver to Lagos?', false],
  ['Do you have that in 128GB and what are the shipping fees?', false],
  ['Do you have that in 128GB, and can I pay on delivery?', false],
  ['Try again please', true],
  ['Show me a Galaxy S24 instead', false],
])('recognizes when to recheck the selected phone in %s', (text, recheck) => {
  expect(rechecksCurrentPhoneChoice(text)).toBe(recheck);
});
