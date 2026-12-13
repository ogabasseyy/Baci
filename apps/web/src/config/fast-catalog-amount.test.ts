import { expect, it } from 'vitest';
import { FAST_CATALOG_AMOUNT } from './fast-catalog-amount';

it('captures a naira amount and scale without consuming the next preference', () => {
  expect(FAST_CATALOG_AMOUNT.exec('₦400k for Samsung')?.slice(0, 4)).toEqual([
    '₦400k',
    '₦',
    '400',
    'k',
  ]);
});
