import { expect, it } from 'vitest';
import { parseRequestedPhoneOptions } from './parse-requested-phone-options';

it.each([
  ["I don't like colors: red or blue. Show me an iPhone 15.", []],
  ["I don't want the iPhone 15 colors: red or blue.", []],
  ['iPhone 15 colors: red or blue', ['red', 'blue']],
  ['Colors: Frosted Coral or blue', ['frosted coral', 'blue']],
])('attaches an affirmative labeled color selection in %s', (text, colors) => {
  expect(parseRequestedPhoneOptions(text).colors).toEqual(colors);
});

it.each([
  'I want no used iPhone 15',
  'I would avoid a used iPhone 15',
])('does not treat a rejected condition as selected in %s', (text) => {
  expect(parseRequestedPhoneOptions(text).conditions).toEqual([]);
});
