import { expect, it } from 'vitest';
import { hasPhoneShoppingFollowUp } from './has-phone-shopping-follow-up';

it.each([
  'Why?',
  'How much is the second one?',
  'How is the battery life?',
  'Should I get it?',
  'Purple please',
  '256 GB',
  'Any color',
  'Which one in red?',
  'Do you have that in 128GB?',
  'Do you have it?',
  'Do they have both?',
  'Does it come with the original box?',
])('considers %s a shopping follow-up', (text) => {
  expect(hasPhoneShoppingFollowUp(text)).toBe(true);
});

it.each([
  '',
  'Thanks.',
  'Who won yesterday?',
  'Is the stock market open?',
  'What is a blue whale?',
  'Do they deliver?',
  'Do it now',
  'Does it arrive today?',
])('skips the paid shopping path for %s', (text) => {
  expect(hasPhoneShoppingFollowUp(text)).toBe(false);
});
