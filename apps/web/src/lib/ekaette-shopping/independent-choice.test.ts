import { storefrontChatCardContext } from '@baci/shared/storefront';
import { expect, it } from 'vitest';
import { independentChoice } from './independent-choice';

const phone = { model: 'iphone 11', storage: [], colors: [], conditions: [] };
const prior = {
  version: 1 as const,
  targets: [phone, { ...phone, model: 'iphone 12' }],
  productIds: ['a', 'b'],
  budget: null,
};
const previous = {
  content:
    storefrontChatCardContext.prefix +
    JSON.stringify([[{ name: 'iPhone 11', id: 'a', focused: true }]]),
};
const plan = {
  intent: 'recheck' as const,
  targets: [],
  budget: null,
  priority: null,
  selectionIndex: 1,
};
it('only isolates a failed selection when the other product identity is unambiguous', () => {
  expect(independentChoice(prior, previous, plan)).toBe(true);
  expect(
    independentChoice(prior, previous, { ...plan, selectionIndex: 0 })
  ).toBe(false);
  expect(
    independentChoice({ ...prior, productIds: ['a', 'a'] }, previous, plan)
  ).toBe(false);
  expect(independentChoice(prior, undefined, plan)).toBe(false);
});
