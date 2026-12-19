import { expect, it } from 'vitest';
import { koraMoney } from './kora-money';

it.each([
  0,
  0.01,
  1.23,
  '0',
  '0.01',
  '10.5',
  '10000000.00',
])('parses NGN amount %j', (value) => {
  expect(koraMoney.parse(value)).toBe(Number(value));
});
it.each([
  -1,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
  0.001,
  1.005,
  '-1',
  '1.001',
  '1e3',
  '1,000',
  '',
  ' 1',
  '1.',
  null,
])('rejects invalid NGN amount %s', (value) => {
  expect(koraMoney.safeParse(value).success).toBe(false);
});
