import { expect, it } from 'vitest';
import {
  productId,
  variantId,
} from '@/lib/chatwoot/product-card-projection.test-support';
import { readShoppingStateHeader } from '@/lib/ekaette-shopping/read-shopping-state-header';
import { vpsShoppingState } from './vps-shopping-state';

const product = { id: productId, name: 'iPhone 11' };
it('gives the planner a model even when no colour has been chosen', () => {
  expect(
    readShoppingStateHeader(vpsShoppingState([product]) ?? null)
  ).toMatchObject({
    productIds: [productId],
    targets: [{ model: 'iphone 11', colors: [], storage: [], conditions: [] }],
  });
});
it('passes the verified SKU preferences across the provider boundary without caching price and stock', () => {
  const header = vpsShoppingState([
    {
      ...product,
      selection: { variant_id: variantId },
      option: {
        attributes: { color: 'Yellow', storage: '256GB' },
        condition: 'used',
      },
    },
  ]);
  const state = readShoppingStateHeader(header ?? null);
  expect(state?.targets[0]).toEqual({
    model: 'iphone 11',
    colors: ['yellow'],
    storage: [256],
    conditions: ['used'],
  });
  expect(state).not.toHaveProperty('price');
});
it('never assigns the wrong position to incomplete comparisons or a variant missing details', () => {
  expect(
    vpsShoppingState([product, { ...product, name: 'Charger' }])
  ).toBeUndefined();
  expect(
    vpsShoppingState([{ ...product, selection: { variant_id: variantId } }])
  ).toBeUndefined();
});

it('keeps relative cost without carrying a price into a later turn', () => {
  const header = vpsShoppingState([
    { ...product, price: 200 },
    { name: 'iPhone 12', id: variantId, price: 100 },
  ]);
  const state = readShoppingStateHeader(header ?? null);
  expect(state?.lowerStartingPriceIndex).toBe(1);
  expect(JSON.stringify(state)).not.toContain('"price"');
});
it('retains the verified phone when the title includes matching options only', () => {
  const card = {
    ...product,
    selection: { variant_id: variantId },
    option: { attributes: { storage: '128GB' } },
  };
  const state = (name: string) => vpsShoppingState([{ ...card, name }]);
  expect(
    readShoppingStateHeader(state('iPhone 11 (128GB)') ?? null)?.targets[0]
  ).toMatchObject({ model: 'iphone 11', storage: [128] });
  expect(state('iPhone 11 Charger')).toBeUndefined();
  expect(state('iPhone 11 (256GB)')).toBeUndefined();
});

it('recognizes the manufacturer prefix of a verified phone without accepting accessory listings', () => {
  const state = (name: string) =>
    vpsShoppingState([
      {
        ...product,
        name,
        selection: { variant_id: variantId },
        option: { attributes: { storage: '128GB' } },
      },
    ]);
  expect(
    readShoppingStateHeader(state('Apple iPhone 11 (128GB)') ?? null)
  ).toMatchObject({
    targets: [{ model: 'iphone 11' }],
    selectedSkus: [{ productId, variantId }],
  });
  for (const name of [
    'Case for Apple iPhone 11',
    'Samsung iPhone 11',
    'Apple iPhone 11 Charger',
    'Apple iPhone 11 (256GB)',
  ])
    expect(state(name)).toBeUndefined();
});
it('treats spelling variants of a grey finish consistently', () => {
  const state = (color: string) =>
    readShoppingStateHeader(
      vpsShoppingState([
        {
          ...product,
          name: 'iPhone 11 (Grey)',
          selection: { variant_id: variantId },
          option: { attributes: { color } },
        },
      ]) ?? null
    );
  expect(state('Grey')?.targets[0].colors).toEqual(['gray']);
  expect(state('Gray')?.targets[0].colors).toEqual(['gray']);
  expect(state('Blue')).toBeUndefined();
});
