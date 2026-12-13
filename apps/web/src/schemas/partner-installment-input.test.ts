import { expect, it } from 'vitest';
import { partnerInstallmentInputSchema } from './partner-installment-input';

it.each([1, Number.MAX_SAFE_INTEGER])('accepts %s kobo', (amount_minor) => {
  expect(partnerInstallmentInputSchema.parse({ amount_minor })).toEqual({
    amount_minor,
  });
});

it.each([
  0,
  -1,
  1.1,
  Number.MAX_SAFE_INTEGER + 1,
  '100',
  null,
  undefined,
])('rejects invalid amount %s', (amount_minor) => {
  expect(
    partnerInstallmentInputSchema.safeParse({ amount_minor }).success
  ).toBe(false);
});

it('rejects additional fields', () => {
  expect(
    partnerInstallmentInputSchema.safeParse({
      amount_minor: 100,
      merchant_id: 'other',
    }).success
  ).toBe(false);
});
