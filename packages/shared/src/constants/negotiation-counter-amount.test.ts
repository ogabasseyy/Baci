import { expect, it } from 'vitest';
import { negotiationCounterAmountLimits } from './negotiation-counter-amount';

it('matches the numeric(12,2) limit of the stored counter amount', () => {
  expect(negotiationCounterAmountLimits).toEqual({
    fractionDigits: 2,
    maxAmount: 9_999_999_999.99,
  });
});
