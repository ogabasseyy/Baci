import { expect, it } from 'vitest';
import { restoreUnavailableChoice } from './restore-unavailable-choice';

const target = {
  model: 'iphone 15',
  colors: ['blue'],
  storage: [128],
  conditions: [],
};
const prior = {
  version: 1 as const,
  budget: null,
  targets: [{ ...target, model: 'iphone 14' }, target],
  productIds: [crypto.randomUUID(), crypto.randomUUID()],
};
const next = {
  ...prior,
  targets: [{ ...target, storage: [512] }],
  budget: { currency: 'NGN', amount: 600000, exclusive: true },
};
it('restores a uniquely identified choice and carries the current budget', () => {
  const result = restoreUnavailableChoice(prior, next);
  expect(result.targets).toMatchObject([target]);
  expect(result.budget).toEqual(next.budget);
  expect(result.productIds).toEqual([prior.productIds[1]]);
});
it('does not restore a different phone or guess between duplicate models', () => {
  expect(restoreUnavailableChoice(prior, next, 0)).toBe(next);
  expect(
    restoreUnavailableChoice({ ...prior, targets: [target, target] }, next)
  ).toBe(next);
});
it('keeps the payment preference when narrowing a comparison to an unavailable capacity', () => {
  const journey = { situation: 'no_credit' as const, creditDeclined: true };
  const restored = restoreUnavailableChoice({ ...prior, journey }, next);
  expect(restored.journey).toEqual(journey);
  expect(restored.targets).toMatchObject([target]);
});
