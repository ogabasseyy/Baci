import { expect, it } from 'vitest';
import type { ChatwootProductCard } from '@/lib/chatwoot/product-card-projection';
import { compileShoppingIntent } from '@/lib/ekaette-shopping/compile-shopping-intent';
import { readShoppingStateHeader } from '@/lib/ekaette-shopping/read-shopping-state-header';
import { summarizePhoneFacts } from './ogabassey-phone-facts';
import { vpsShoppingState } from './vps-shopping-state';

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
        id: crypto.randomUUID(),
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
  expect(state.variantIds).toEqual([physical]);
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
  expect(lookup(['yellow']).state.variantIds).toBeUndefined();
});
