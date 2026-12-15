import { expect, it } from 'vitest';
import type { FastCatalogReply } from '@/app/api/chat/fast-catalog-reply';
import { buildCatalogShoppingState } from './build-catalog-shopping-state';
import { compileShoppingIntent } from './compile-shopping-intent';

const iphone = '22222222-2222-4222-8222-222222222222';
const galaxy = '33333333-3333-4333-8333-333333333333';
const user = (content: string) => [{ role: 'user' as const, content }];

function cards(...ids: string[]): FastCatalogReply['events'] {
  return [
    {
      type: 'present_products',
      title: 'Phones',
      intent: 'details',
      products: ids.map((id) => ({
        id,
        name: id === iphone ? 'iPhone 15' : 'Galaxy S24',
        slug: null,
        category: null,
        brand: null,
        description: null,
        imageUrl: null,
        hasVariants: true,
        manageStock: true,
        price: 450000,
        stock: 1,
      })),
    },
  ];
}

it('carries the verified ID together with the explicit storage, condition and budget', () => {
  const turn = buildCatalogShoppingState(
    user('Show me a used 128 GB iPhone 15 under ₦600,000'),
    'NGN',
    cards(iphone)
  );
  expect(turn).toMatchObject({
    productIds: [iphone],
    targets: [{ model: 'iphone 15', storage: [128], conditions: ['used'] }],
    budget: { currency: 'NGN', amount: 600000, exclusive: true },
  });
});

it('keeps the comparison order and each phone’s individual budget', () => {
  const turn = buildCatalogShoppingState(
    user('Compare an iPhone 15 under ₦600,000 and a Galaxy S24 under ₦750,000'),
    'NGN',
    cards(iphone, galaxy)
  );
  expect(turn).toMatchObject({
    budget: null,
    productIds: [iphone, galaxy],
    targets: [
      { model: 'iphone 15', budget: { amount: 600000 } },
      { model: 'galaxy s24', budget: { amount: 750000 } },
    ],
  });
});

it('pins the ordinal follow-up to a shared listing while preserving selected storage', () => {
  const previous = buildCatalogShoppingState(
    user('Compare iPhone 15 128GB and iPhone 15 256GB'),
    'NGN',
    cards(iphone),
    [iphone, iphone]
  );
  expect(previous?.targets.map(({ storage }) => storage)).toEqual([
    [128],
    [256],
  ]);
  const followUp = compileShoppingIntent(
    {
      intent: 'lookup',
      priority: 'price',
      budget: null,
      targets: [
        {
          model: 'iPhone 15',
          storage: [256],
          colors: [],
          conditions: [],
          reference: 1,
        },
      ],
    },
    'NGN',
    previous,
    'How much is the second one?'
  );
  expect(followUp?.productIdFor(0)).toBe(iphone);
  expect(followUp?.selectionFor('iphone 15', 0).storage).toEqual([256]);
});

it('avoids pinning an ambiguous or unverified group', () => {
  const messages = user('Compare iPhone 15 and Galaxy S24');
  expect(
    buildCatalogShoppingState(messages, 'NGN', cards(iphone))
  ).toBeUndefined();
  expect(
    buildCatalogShoppingState(messages, 'NGN', cards(iphone, 'a-slug'))
  ).toBeUndefined();
  expect(buildCatalogShoppingState(messages, 'NGN', [])).toBeUndefined();
});

it('remembers which listing started lower without copying prices', () => {
  const events = cards(iphone, galaxy);
  events[0].products[0].price = 100;
  events[0].products[1].price = 200;
  const state = buildCatalogShoppingState(
    user('Compare iPhone 15 and Galaxy S24'),
    'NGN',
    events
  );
  expect(state?.lowerStartingPriceIndex).toBe(0);
});
