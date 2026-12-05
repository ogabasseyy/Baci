import { expect, it } from 'vitest';
import { rechecksCurrentPhoneChoice } from './rechecks-current-phone-choice';

it.each([
  ['How much is the second one?', true],
  ['Is it in stock?', true],
  ['Try again please', true],
  ['Show me a Galaxy S24 instead', false],
])('recognizes when to recheck the selected phone in %s', (text, recheck) => {
  expect(rechecksCurrentPhoneChoice(text)).toBe(recheck);
});
