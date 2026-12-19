import { expect, it } from 'vitest';
import { getPhoneLookupSubject } from './get-phone-lookup-subject';

it.each([
  ['Is it still in stock?', 'availability', 'it'],
  ['Is my laptop currently available?', 'availability', 'my laptop'],
  ['Is the second one still sold out?', 'availability', 'the second one'],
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
  expect(getPhoneLookupSubject(text)).toMatchObject({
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

it.each([
  ['Is the linen dress sold out in black?', ' in black?'],
  ['Is the linen dress available? I need size 42.', '? I need size 42.'],
  ['How much does the linen dress cost? I want red.', ' I want red.'],
])('separates the complete request from later modifiers in %s', (text, modifiers) => {
  const subject = getPhoneLookupSubject(text);
  expect(text.slice(subject?.requestEnd)).toBe(modifiers);
});
