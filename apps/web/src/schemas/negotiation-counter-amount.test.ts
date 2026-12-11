import { describe, expect, it } from 'vitest';
import { negotiationCounterAmount } from './negotiation-counter-amount';

describe('negotiationCounterAmount', () => {
  it.each([0.01, 6000.5, 9999999999.99])('accepts %s', (amount) => {
    expect(negotiationCounterAmount.parse(amount)).toBe(amount);
  });

  it.each([
    0,
    -1,
    6000.501,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    10000000000,
  ])('rejects %s', (amount) => {
    expect(negotiationCounterAmount.safeParse(amount).success).toBe(false);
  });
});
