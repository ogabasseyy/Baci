import { expect, it } from 'vitest';
import { verifiesFamilySuffix } from './verifies-family-suffix';

it('identifies the abbreviated comparison boundary', () => {
  expect(
    verifiesFamilySuffix(
      ['iphone 11', 'iphone 12'],
      ' in black and 12 in white'
    )
  ).toEqual({ start: 14, end: 16 });
});
it.each([
  ['pixel 12', ' and 12'],
  ['iphone 12 pro', ' and 12'],
  ['iphone 12', ' for 12 months'],
  ['iphone 12', ' and 120k'],
  ['iphone 12', ' and 13'],
  ['iphone 12', ' and 12 Pro for photos'],
  ['iphone 12', ' for ₦12'],
])('rejects unrelated suffixes for %s %s', (second, tail) => {
  expect(verifiesFamilySuffix(['iphone 11', second], tail)).toBeFalsy();
});
