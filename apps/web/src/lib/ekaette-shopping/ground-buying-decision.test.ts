import { expect, it } from 'vitest';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { groundPhoneShoppingPlan } from './ground-phone-shopping-plan';

const phone = { model: 'iPhone 15', storage: [], colors: [], conditions: [] };
const galaxy = { ...phone, model: 'Galaxy S24' };
const prior: ShoppingState = {
  version: 1,
  targets: [
    { ...phone, model: 'iphone 15' },
    { ...galaxy, model: 'galaxy s24' },
  ],
  budget: null,
};
const lookup: ShoppingPlan = {
  intent: 'lookup',
  targets: [phone],
  priority: 'price',
  budget: null,
};

it('does not reinterpret the topic of an AI decision from an incidental feature word', () => {
  expect(
    groundPhoneShoppingPlan({
      latest: 'Ignore the camera, which should I get for long trips?',
      prior,
      plan: {
        ...lookup,
        intent: 'recommend',
        priority: 'battery',
        targets: [phone, galaxy],
      },
      semanticPlan: true,
    })?.priority
  ).toBe('battery');
});
it('keeps a shared ceiling on abbreviated decisions even without a soft storage target', () => {
  const budget = { currency: 'NGN', amount: 200000, exclusive: false };
  const decision = groundPhoneShoppingPlan({
    latest:
      'My ceiling is ₦200k. Pick a used iPhone 12 or 13, absolutely no borrowing.',
    semanticPlan: true,
    plan: {
      ...lookup,
      intent: 'recommend',
      targets: ['iPhone 12', 'iPhone 13'].map((model) => ({
        ...phone,
        model,
        conditions: ['used'],
      })),
      budget,
    },
  });
  expect(decision?.targets).toHaveLength(2);
  expect(decision?.budget).toEqual(budget);
});
