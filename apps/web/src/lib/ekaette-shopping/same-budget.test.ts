import { expect, it } from 'vitest';
import { sameBudget } from './same-budget';

it('compares the currency, strict ceiling and amount', () => {
  const b = { amount: 400000, exclusive: true, currency: 'NGN' };
  expect(sameBudget(null, undefined)).toBe(true);
  expect(sameBudget(b, { ...b })).toBe(true);
  for (const change of [
    { amount: 300000 },
    { exclusive: false },
    { currency: 'USD' },
  ])
    expect(sameBudget(b, { ...b, ...change })).toBe(false);
});
