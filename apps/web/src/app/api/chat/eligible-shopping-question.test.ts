import { expect, it } from 'vitest';
import { eligibleShoppingQuestion as eligible } from './eligible-shopping-question';

it('routes catalogue lookups and contextual follow-ups without accepting arbitrary names', () => {
  expect(eligible('iPhone 11', false)).toBe(true);
  expect(eligible('Samsung Galaxy S25 Ultra', false)).toBe(true);
  expect(eligible('Galaxy A55', false)).toBe(true);
  expect(eligible('Galaxy S25441220', false)).toBe(false);
  for (const question of [
    'Is that exact one in stock?',
    'Yellow 256 GB',
    'What red flags should I watch out for?',
  ]) {
    expect(eligible(question, true)).toBe(true);
    expect(eligible(question, false)).toBe(false);
  }
  for (const text of [
    'Ada Lovelace',
    'Deliver iPhone 11 to 12 Adeola Odeku Street',
    'Call me about the iPhone 11',
    'iPhone 11, zero eight zero one two three four five six seven eight',
  ]) {
    expect(eligible(text, true)).toBe(false);
  }
});
