import { expect, it } from 'vitest';
import { splitOrdinalPhoneClauses } from './split-ordinal-phone-clauses';

it('follows selector order while retaining a condition before the first reference', () => {
  expect(
    splitOrdinalPhoneClauses(
      'I need new for the second, but the first must be unlocked'
    )
  ).toEqual(['the first must be unlocked', 'I need new for the second']);
});

it('retains a configuration described before its ordinal reference', () => {
  expect(
    splitOrdinalPhoneClauses('128 GB for the first and 256 GB for the second')
  ).toEqual(['128 GB for the first', '256 GB for the second']);
});

it('preserves a single referred position without adding a second requirement', () => {
  expect(splitOrdinalPhoneClauses('Keep the first one unlocked')).toEqual([
    'Keep the first one unlocked',
    '',
  ]);
  expect(splitOrdinalPhoneClauses('What is the price of the latter?')).toEqual([
    '',
    'What is the price of the latter?',
  ]);
  expect(splitOrdinalPhoneClauses('Keep both phones unlocked')).toBeUndefined();
});
