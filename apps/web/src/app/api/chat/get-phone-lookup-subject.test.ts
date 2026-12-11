import { expect, it } from 'vitest';
import { getPhoneLookupSubject } from './get-phone-lookup-subject';

it.each([
  ['How much does the yellow 128GB cost?', 'price', 'the yellow 128GB'],
  ['What is the price of the 128GB yellow?', 'price', 'the 128GB yellow?'],
  [
    'Is the yellow 128GB in stock for Black Friday?',
    'availability',
    'the yellow 128GB',
  ],
  ['Do you carry the yellow 128GB?', 'availability', 'the yellow 128GB?'],
  ['Show me the 128GB yellow.', 'direct', 'the 128GB yellow.'],
  ['Yellow 128GB stock please?', 'postfix', 'Yellow 128GB'],
])('locates the exact subject in %s', (text, kind, value) => {
  expect(getPhoneLookupSubject(text)).toEqual({
    kind,
    value,
    start: text.indexOf(value),
    end: text.indexOf(value) + value.length,
  });
});

it.each([
  'Thanks!',
  'Are the holidays busy?',
  'Are you open tomorrow?',
])('leaves an unrelated question alone: %s', (text) =>
  expect(getPhoneLookupSubject(text)).toBeNull());
