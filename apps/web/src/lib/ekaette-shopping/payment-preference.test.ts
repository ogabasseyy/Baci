import { expect, it } from 'vitest';
import { paymentPreference } from './payment-preference';

const refused = {
  situation: 'no_credit' as const,
  creditUpdate: 'unchanged' as const,
};
it('records a refusal before the first product choice', () => {
  expect(paymentPreference(refused)).toEqual({
    version: 1,
    targets: [],
    budget: null,
    journey: { situation: 'no_credit', creditDeclined: true },
  });
});
it('keeps product choices, budget and a previous refusal when a shopper asks about credit', () => {
  const prior = {
    ...paymentPreference(refused),
    targets: [
      { model: 'iphone 12', colors: ['red'], storage: [128], conditions: [] },
    ],
    budget: { currency: 'NGN', amount: 400000, exclusive: false },
  };
  const next = paymentPreference(
    { situation: 'instalments', creditUpdate: 'unchanged' as const },
    prior
  );
  expect(next.targets).toEqual(prior.targets);
  expect(next.budget).toEqual(prior.budget);
  expect(next.journey.creditDeclined).toBe(true);
  expect(prior.journey.situation).toBe('no_credit');
});
it('reopens only for explicit reconsideration, never an urgent need alone', () => {
  const prior = paymentPreference(refused);
  const change = { creditUpdate: 'accept' as const };
  expect(
    paymentPreference(
      { creditUpdate: 'unchanged' as const, situation: 'need_now' },
      prior
    ).journey.creditDeclined
  ).toBe(true);
  expect(
    paymentPreference({ ...change, situation: 'need_now' }, prior).journey
      .creditDeclined
  ).toBe(false);
  expect(
    paymentPreference({ ...change, situation: 'no_credit' }, prior).journey
      .creditDeclined
  ).toBe(true);
  expect(
    paymentPreference({ ...change, situation: 'instalments' }, prior).journey
      .creditDeclined
  ).toBe(false);
  expect(
    paymentPreference(
      { situation: 'instalments', creditUpdate: 'decline' },
      prior
    ).journey.creditDeclined
  ).toBe(true);
});
