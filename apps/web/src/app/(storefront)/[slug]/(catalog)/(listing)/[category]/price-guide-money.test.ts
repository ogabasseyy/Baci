import { expect, it } from 'vitest';
import { money } from './price-guide-money';

it.each([
  [0, '₦0'],
  [1000.49, '₦1,000'],
  [999999.5, '₦1,000,000'],
] as const)('formats %s in whole naira', (price, expected) => {
  expect(money(price)).toBe(expected);
});
