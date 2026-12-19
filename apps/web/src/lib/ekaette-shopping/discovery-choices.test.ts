import { expect, it } from 'vitest';
import { buildFastCatalogReply } from '@/app/api/chat/fast-catalog-reply';
import { advanceCoaching } from './advance-coaching';
import { discoveryChoices } from './discovery-choices';

const id = '22222222-2222-4222-8222-222222222222';
const card = {
  brand: 'Apple',
  category: 'Smartphones',
  description: null,
  has_variants: false,
  id,
  image_url: null,
  manage_stock: false,
  name: 'Apple iPhone 15 512GB',
  price: 350000,
  slug: 'iphone-15',
  status: 'active',
  stock: 0,
};
it('retains the position and identity of configured titles, never their options', async () => {
  const reply = await buildFastCatalogReply(
    ['Show me phones under ₦400,000'],
    [{ id: 'phones', name: 'Smartphones', slug: 'smartphones' }],
    async () => [
      {
        ...card,
        id: '11111111-1111-4111-8111-111111111111',
        name: 'iPhone 15 case',
      },
      card,
    ],
    'NGN'
  );
  if (!reply) throw Error('no cards');
  const state = discoveryChoices(reply);
  const prior = {
    version: 1 as const,
    targets: [],
    budget: { amount: 300000, currency: 'NGN', exclusive: true },
    coaching: {
      priority: 'battery' as const,
      requirements: { storage: [256] },
    },
  };
  expect(
    discoveryChoices({ ...reply, searchBudget: undefined }, prior)
  ).toMatchObject({ budget: prior.budget, coaching: prior.coaching });
  const reduced = advanceCoaching(
    {
      intent: 'discover',
      continuesDecision: true,
      priority: null,
      targets: [],
      budget: null,
      clearRequirements: ['colors'],
    },
    'candidates',
    {
      ...prior,
      coaching: {
        ...prior.coaching,
        requirements: { storage: [256], colors: ['blue'] },
        pendingAxes: ['colors'],
      },
    },
    { options: {} }
  );
  const relaxed = discoveryChoices(reply, reduced.state);
  expect(relaxed?.coaching?.requirements).toEqual({ storage: [256] });
  expect(relaxed?.coaching?.pendingAxes ?? []).not.toContain('colors');
  expect(state?.displayed).toEqual([
    null,
    { productId: id, model: 'iphone 15' },
  ]);
  expect(state?.budget?.exclusive).toBe(true);
});
it('keeps a journey but no stale cards for an empty result', () => {
  const journey = { situation: 'save_first' as const, creditDeclined: true };
  expect(
    discoveryChoices({ text: 'none', events: [] }, { budget: null, journey })
  ).toEqual({ version: 1, budget: null, targets: [], journey });
});
it('retains the revised spending limit independently of result count', async () => {
  const reply = await buildFastCatalogReply(
    ['Show me phones under ₦300,000'],
    [{ id: 'phones', name: 'Smartphones', slug: 'smartphones' }],
    async () => [],
    'NGN'
  );
  if (!reply) throw Error('missing reply');
  const next = discoveryChoices(reply, {
    budget: { amount: 500000, currency: 'NGN', exclusive: true },
    coaching: { priority: 'battery' },
  });
  expect(next?.budget?.amount).toBe(300000);
});

it('keeps a verified first-turn budget even when there are no cards or coaching', async () => {
  const reply = await buildFastCatalogReply(
    ['Show me phones under ₦300,000'],
    [{ id: 'phones', name: 'Smartphones', slug: 'smartphones' }],
    async () => [],
    'NGN'
  );
  if (!reply) throw Error('missing reply');
  const first = discoveryChoices(reply);
  const budget = { amount: 300000, currency: 'NGN', exclusive: true };
  expect(first).toEqual({ version: 1, targets: [], budget });
  expect(
    discoveryChoices({ text: 'empty', events: [] }, first)?.budget
  ).toEqual(budget);
  expect(
    discoveryChoices({ text: 'empty', events: [] }, { budget: null })
  ).toBeUndefined();
});
