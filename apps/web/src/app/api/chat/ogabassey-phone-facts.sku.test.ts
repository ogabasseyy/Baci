import { expect, it } from 'vitest';
import type { ChatwootProductCard } from '@/lib/chatwoot/product-card-projection';
import { compileShoppingIntent } from '@/lib/ekaette-shopping/compile-shopping-intent';
import { readShoppingStateHeader } from '@/lib/ekaette-shopping/read-shopping-state-header';
import { summarizePhoneFacts } from './ogabassey-phone-facts';
import { vpsShoppingState } from './vps-shopping-state';

const productId = crypto.randomUUID();
const physical = crypto.randomUUID();
const electronic = crypto.randomUUID();
const attributes = {
  storage: '128GB',
  color: 'Blue',
  sim_type: 'Physical SIM',
};
const card: ChatwootProductCard = {
  name: 'iPhone 13',
  slug: 'iphone-13',
  price: 300000,
  availability: 'in_stock',
  currency: 'NGN',
  variants: [
    { id: physical, attributes, price: 500000, availability: 'in_stock' },
    {
      id: electronic,
      attributes: { ...attributes, sim_type: 'eSIM' },
      price: 300000,
      availability: 'in_stock',
    },
  ],
};
const money = new Intl.NumberFormat('en-NG', {
  style: 'currency',
  currency: 'NGN',
});
function lookup(colors = ['blue']) {
  const prior = readShoppingStateHeader(
    vpsShoppingState([
      {
        id: productId,
        name: card.name,
        selection: { variant_id: physical },
        option: { attributes },
      },
    ]) ?? null
  );
  if (!prior) throw Error('missing state');
  const budget = { amount: 400000, exclusive: false, currency: 'NGN' };
  const intent = compileShoppingIntent(
    {
      intent: 'lookup',
      priority: 'stock',
      targets: [{ ...prior.targets[0], reference: 0, colors }],
      budget,
    },
    'NGN',
    prior
  );
  if (!intent) throw Error('missing intent');
  return {
    pinned: intent.productIdFor(0),
    picked: intent.selectionFor('iphone 13'),
    budget,
    state: intent.state,
  };
}
it('never substitutes cheaper eSIM for the selected physical SIM across a budget change', () => {
  const { picked, budget, state } = lookup();
  expect(summarizePhoneFacts(card, picked, budget, money)).toMatchObject({
    failure: 'over_budget',
  });
  expect(summarizePhoneFacts(card, picked, undefined, money)).toMatchObject({
    min: 500000,
    selection: { variant_id: physical },
  });
  expect(state.selectedSkus).toEqual([{ productId, variantId: physical }]);
});
it('does not offer a different SKU when the selected SIM disappears', () => {
  const { picked } = lookup();
  const replacement = { ...card, variants: card.variants.slice(1) };
  const facts = summarizePhoneFacts(replacement, picked, undefined, money);
  expect(facts.min).toBeUndefined();
  expect(facts.selection).toBeUndefined();
  expect(facts.line).not.toContain('Available storage');
});
it('releases the previous SKU for a different finish', () => {
  expect(lookup(['yellow']).state.selectedSkus).toBeUndefined();
});

it('keeps the product and SKU together when a new budget rules out the selection', () => {
  const selection = lookup();
  expect(selection.pinned).toBe(productId);
  expect(selection.state.productIds).toEqual([productId]);
  expect(lookup(['yellow']).pinned).toBeUndefined();
});

it('keeps a single exact SKU while the other comparison listing remains unresolved', () => {
  const prior = lookup().state;
  const next = compileShoppingIntent(
    {
      intent: 'compare',
      priority: 'price',
      targets: [
        { ...prior.targets[0], reference: 0 },
        { model: 'iphone 14', storage: [], conditions: [], colors: [] },
      ],
      budget: prior.budget,
    },
    'NGN',
    prior
  );
  if (!next) throw Error('missing comparison');
  const again = compileShoppingIntent(
    {
      intent: 'lookup',
      priority: 'stock',
      targets: [{ ...next.state.targets[0], reference: 0 }],
      budget: next.state.budget,
    },
    'NGN',
    next.state
  );
  expect(again?.productIdFor(0)).toBe(productId);
  expect(again?.selectionFor('iphone 13')).toMatchObject({
    variantId: physical,
  });
});
it('suggests a compatible size within budget without substituting it for the requested phone', () => {
  const products: ChatwootProductCard = {
    ...card,
    variants: [
      {
        ...card.variants[0],
        attributes: { storage: '512GB', color: 'Blue' },
        price: 600000,
        condition: 'used',
      },
      {
        ...card.variants[1],
        attributes: { storage: '256GB', color: 'Blue' },
        price: 350000,
        condition: 'used',
      },
    ],
  };
  const choice = { storage: [512], colors: ['blue'], conditions: ['used'] };
  const budget = { amount: 400000, exclusive: false };
  const facts = summarizePhoneFacts(products, choice, budget, money);
  expect(facts.line).toContain('256 GB');
  expect(facts.failure).toBe('over_budget');
  expect(facts.selection).toBeUndefined();
  expect(
    summarizePhoneFacts(
      products,
      { ...choice, variantId: physical },
      budget,
      money
    ).line
  ).not.toContain('256 GB');
});
