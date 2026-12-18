import { expect, it } from 'vitest';
import { proposedActionSchema } from './ekaette-proposed-action';

const item = {
  model: 'iphone 13',
  colors: [],
  storage: [],
  anchor: 'saved',
  reference: 5,
};
const base = {
  intent: 'lookup',
  targets: [item],
  budget: null,
  priority: null,
};
it('restricts model choices separately from the six displayed card positions', () => {
  for (const modelPreference of [null, 0, 1])
    expect(
      proposedActionSchema.parse({ ...base, modelPreference }).modelPreference
    ).toBe(modelPreference);
  for (const modelPreference of [0.5, -1, 2])
    expect(
      proposedActionSchema.safeParse({ ...base, modelPreference }).success
    ).toBe(false);
  expect(
    proposedActionSchema.safeParse({
      ...base,
      targets: [{ ...item, reference: 6 }],
    }).success
  ).toBe(false);
  expect(
    proposedActionSchema.safeParse({ ...base, intent: 'recheck' }).success
  ).toBe(false);
});
