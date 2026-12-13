import { expect, it } from 'vitest';
import { conflictsWithSelection } from './conflicts-with-selection';

const target = {
  model: 'iphone 15',
  storage: [128],
  conditions: [],
  colors: ['yellow'],
};
it.each([
  'The blue 256GB',
  'iPhone 14 instead',
  'I no wan pass 300k',
  'Only unlocked',
  'Make it brand new',
  'The 128GB for USD 300k',
])('detects a conflicting request: %s', (text) => {
  expect(conflictsWithSelection(text, 'NGN', target)).toBe(true);
});
it('keeps unrelated context out of the selection', () =>
  expect(
    conflictsWithSelection('I use a red case. Still available?', 'NGN', target)
  ).toBe(false));
