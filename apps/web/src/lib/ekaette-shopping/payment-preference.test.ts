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

it('keeps savings separate from a refusal across factual and general follow-ups', () => {
  const saved = paymentPreference({
    situation: 'save_first',
    creditUpdate: 'unchanged',
  });
  expect(saved.journey).toMatchObject({
    creditDeclined: false,
    savingsPreferred: true,
  });
  const info = paymentPreference(
    { situation: 'credit_information', creditUpdate: 'unchanged' },
    saved
  );
  const advice = paymentPreference(
    { situation: 'compare_plans', creditUpdate: 'unchanged' },
    info
  );
  expect(advice.journey).toMatchObject({
    creditDeclined: false,
    savingsPreferred: true,
  });
  expect(
    paymentPreference({ situation: 'need_now', creditUpdate: 'accept' }, advice)
      .journey.savingsPreferred
  ).toBeUndefined();
  expect(
    paymentPreference(
      { situation: 'credit_information', creditUpdate: 'unchanged' },
      paymentPreference(refused)
    ).journey.creditDeclined
  ).toBe(true);
});
it('upgrades a legacy savings checkpoint without reviving a cleared goal', () => {
  const prior = {
    ...paymentPreference(refused),
    journey: { situation: 'save_first' as const, creditDeclined: false },
  };
  const followUp = {
    situation: 'compare_plans' as const,
    creditUpdate: 'unchanged' as const,
  };
  expect(paymentPreference(followUp, prior).journey.savingsPreferred).toBe(
    true
  );
  const changed = paymentPreference(
    { situation: 'save_first', creditUpdate: 'accept' },
    prior
  );
  expect(
    paymentPreference(followUp, changed).journey.savingsPreferred
  ).toBeUndefined();
});

it('applies a change of mind independently of an availability question', () => {
  const prior = paymentPreference({
    situation: 'save_first',
    creditUpdate: 'decline',
  });
  const info = paymentPreference(
    { situation: 'credit_information', creditUpdate: 'accept' },
    prior
  );
  expect(info.journey).toEqual({
    situation: 'credit_information',
    creditDeclined: false,
  });
  expect(
    paymentPreference(
      { situation: 'instalments', creditUpdate: 'unchanged' },
      info
    ).journey.creditDeclined
  ).toBe(false);
});
