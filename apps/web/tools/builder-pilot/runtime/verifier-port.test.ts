import { expect, it } from 'vitest';
import { isValidPort } from './verifier-port';

it('accepts only nonzero integer TCP ports', () => {
  expect([1, 18796, 65535].every(isValidPort)).toBe(true);
  expect(
    [-1, 0, 1.5, 65536, Number.NaN, Number.POSITIVE_INFINITY].some(isValidPort)
  ).toBe(false);
});
