import { expect, it } from 'vitest';
import type { FastCatalogReply } from '@/app/api/chat/fast-catalog-reply';
import { attachShoppingProductIds } from './attach-shopping-product-ids';
import { compileShoppingIntent } from './compile-shopping-intent';

const first = '22222222-2222-4222-8222-222222222222';
const second = '33333333-3333-4333-8333-333333333333';
const models = ['iphone 15', 'galaxy s24'];
const intent = compileShoppingIntent(
  {
    intent: 'compare',
    targets: models.map((model) => ({
      model,
      storage: [],
      colors: [],
      conditions: [],
    })),
    priority: 'price',
    budget: null,
  },
  'NGN'
);
if (!intent) throw new Error('Comparison fixture could not be compiled');

function cards(ids: string[]): Pick<FastCatalogReply, 'events'> {
  return {
    events: [
      {
        type: 'present_products',
        intent: 'details',
        title: 'Comparison',
        products: ids.map((id, index) => ({
          id,
          name: models[index] ?? 'Phone',
          slug: null,
          brand: null,
          category: null,
          price: 10,
          stock: 1,
          imageUrl: null,
          description: null,
          hasVariants: false,
          manageStock: true,
        })),
      },
    ],
  };
}

it('keeps the order of both confirmed product IDs', () => {
  expect(attachShoppingProductIds(intent, cards([first, second]))).toEqual({
    ...intent.state,
    productIds: [first, second],
  });
});

it('keeps both choices bound to a verified shared listing', () => {
  const reply = { ...cards([first]), targetProductIds: [first, first] };
  expect(attachShoppingProductIds(intent, reply)?.productIds).toEqual([
    first,
    first,
  ]);
});

it.each([
  [first],
  [first, 'product-slug'],
])('keeps preferences when product IDs are incomplete or invalid', (...ids) => {
  expect(attachShoppingProductIds(intent, cards(ids))).toEqual(intent.state);
});

it('leaves state alone when the shopper has yet to clarify a model', () => {
  expect(
    attachShoppingProductIds(null, cards([first, second]))
  ).toBeUndefined();
  expect(
    attachShoppingProductIds(
      { ...intent, compareWithMissingReference: true },
      cards([first, second])
    )
  ).toEqual(intent.state);
});

it('maps relative cost to the original target order independently of presentation order', () => {
  const reply = {
    ...cards([second, first]),
    targetProductIds: [first, second],
  };
  reply.events[0].products[0].price = 5;
  expect(attachShoppingProductIds(intent, reply)?.lowerStartingPriceIndex).toBe(
    1
  );
  expect(
    attachShoppingProductIds(intent, {
      ...reply,
      targetProductIds: [first, first],
    })?.lowerStartingPriceIndex
  ).toBeUndefined();
});

it('remembers a suggestion independently of selected options and prices', () => {
  const suggestion = { index: 1, gb: 256, condition: 'used' as const };
  const reply = { ...cards([first, second]), suggestion };
  const saved = attachShoppingProductIds(intent, reply);
  expect(saved).toMatchObject({ suggestion, focusedIndex: 1 });
  expect(saved?.targets[1].storage).toEqual([]);
});
it('keeps the suggested tier when the other phone has no affordable card', () => {
  const suggestion = { index: 1, gb: 128 };
  const saved = attachShoppingProductIds(intent, {
    ...cards([second]),
    targetProductIds: [],
    suggestion,
  });
  expect(saved).toMatchObject({ suggestion, focusedIndex: 1 });
  expect(saved?.productIds).toBeUndefined();
});

it('retains a technical detour’s suggestion only after confirming both original listings', () => {
  if (!intent) throw new Error('missing comparison');
  const detour = {
    ...intent,
    carriedSuggestion: { index: 1, gb: 128 },
    productIdFor: (index: number) => [first, second][index],
  };
  expect(
    attachShoppingProductIds(detour, cards([first, second]))
  ).toMatchObject({ suggestion: { index: 1, gb: 128 }, focusedIndex: 1 });
  for (const ids of [[first], [second, first], [first, first]]) {
    expect(
      attachShoppingProductIds(detour, cards(ids))?.suggestion
    ).toBeUndefined();
  }
});
