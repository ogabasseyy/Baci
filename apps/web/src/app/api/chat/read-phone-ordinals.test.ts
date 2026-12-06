import { expect, it } from 'vitest';
import { readPhoneOrdinals } from './read-phone-ordinals';

it.each([
  ['How much is first?', true, false, 0],
  ['How much is the latter?', false, true, 1],
  ['Compare the first and second phones', true, true, undefined],
  ['Is it available?', false, false, undefined],
])('reads the selected ordinal in %s', (text, first, second, index) => {
  expect(readPhoneOrdinals(text)).toEqual({ first, second, index });
});
