import { expect, it } from 'vitest';
import { buildFastCatalogReply } from '@/app/api/chat/fast-catalog-reply';
import { bindDiscovery, discoveryChoices } from './discovery-choices';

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
  expect(state?.displayed).toEqual([
    null,
    { productId: id, model: 'iphone 15' },
  ]);
  const plan = {
    intent: 'lookup' as const,
    targets: [
      {
        model: 'iphone 15',
        colors: [],
        conditions: [],
        storage: [],
        reference: 1,
      },
    ],
    budget: null,
    priority: null,
  };
  const bound = bindDiscovery(plan, state);
  expect(bound?.prior?.productIds).toEqual([id]);
  expect(bound?.prior?.targets[0]?.storage).toEqual([]);
  expect(bound?.prior?.budget?.exclusive).toBe(true);
  expect(
    bindDiscovery(
      { ...plan, targets: [{ ...plan.targets[0], reference: 0 }] },
      state
    )
  ).toBeUndefined();
  expect(
    bindDiscovery(
      { ...plan, targets: [{ ...plan.targets[0], model: 'iphone 11' }] },
      state
    )
  ).toBeUndefined();
});
it('keeps a journey but no stale cards for an empty result', () => {
  const journey = { situation: 'save_first' as const, creditDeclined: true };
  expect(
    discoveryChoices(
      { text: 'none', events: [] },
      { version: 1, budget: null, targets: [], journey }
    )
  ).toEqual({ version: 1, budget: null, targets: [], journey });
});
