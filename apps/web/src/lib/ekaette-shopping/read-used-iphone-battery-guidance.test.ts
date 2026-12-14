import { expect, it } from 'vitest';
import { matchOgabasseyPhoneModels } from '@/app/api/chat/match-ogabassey-phone-models';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { readUsedIphoneBatteryGuidance } from './read-used-iphone-battery-guidance';

const prior: ShoppingState = {
  version: 1,
  targets: [
    { model: 'iphone 15', storage: [256], conditions: ['used'], colors: [] },
  ],
  budget: null,
};

function read(
  question: string,
  state?: ShoppingState,
  merchant = 'ogabassey',
  budgetChange?: ShoppingState['budget']
) {
  return readUsedIphoneBatteryGuidance(
    merchant,
    question,
    state,
    matchOgabasseyPhoneModels(question),
    budgetChange
  );
}

it('qualifies the range for a named model and distinguishes a requirement', () => {
  expect(
    read('What’s the battery health of the used iPhone 15?')
  ).toMatchObject({
    intent: 'question',
    text: expect.stringContaining('85% to 95%'),
  });
  expect(
    read('Show a used iPhone 15 with at least 90% battery health')
  ).toMatchObject({
    intent: 'requirement',
    text: expect.stringContaining('can’t confirm that a unit meets'),
  });
});

it('preserves the selected model for a reference and drops it for a switch', () => {
  expect(read('Battery health?', prior)?.state).toEqual(prior);
  const switched = read(
    'What’s the battery health of a used iPhone 13?',
    prior
  );
  expect(switched?.text).toContain('85% to 95%');
  expect(switched?.state).toBeUndefined();
});

it('applies a finish when the question explicitly names the phone in that finish', () => {
  expect(
    read('What is the battery health of a used iPhone 15 in blue?', prior)
      ?.state?.targets[0].colors
  ).toEqual(['blue']);
});

it.each([
  ['It must have battery health above 90%, and I want 128 GB', undefined],
  [
    'It must have battery health above 90%, and stay under ₦700,000',
    { amount: 700000, currency: 'NGN', exclusive: true },
  ],
] as const)('leaves a requirement with a new shopping preference to the catalog flow: %s', (question, budgetChange) => {
  expect(read(question, prior, 'ogabassey', budgetChange)).toMatchObject({
    intent: 'requirement',
    state: undefined,
  });
});

it.each([
  'What is battery health on an iPhone 15?',
  'What does battery health mean on an iPhone 15?',
  'What is the battery health of an open-box iPhone 15?',
  'What is battery health on the brand-new iPhone 15?',
  'Compare battery health on the iPhone 15 and Galaxy S24',
  'What red flags should I check, including battery health, on a used iPhone 15?',
])('leaves questions outside the used iPhone range to the normal flow: %s', (question) => {
  expect(read(question)).toBeUndefined();
});

it('does not attach the range to a different merchant or an unknown phone', () => {
  expect(read('Battery health?', prior, 'another-shop')).toBeUndefined();
  expect(read('Battery health?')).toBeUndefined();
});
it('keeps the selected SKU when only the budget changes during battery advice', () => {
  const productId = crypto.randomUUID();
  const selected = {
    ...prior,
    productIds: [productId],
    selectedSkus: [{ productId, variantId: crypto.randomUUID() }],
  };
  const budget = { amount: 400000, currency: 'NGN', exclusive: false };
  expect(
    read('Battery health?', selected, 'ogabassey', budget)?.state
  ).toMatchObject({
    budget,
    selectedSkus: selected.selectedSkus,
    productIds: selected.productIds,
  });
  expect(
    read('What’s the battery health of the blue used iPhone 15?', selected)
      ?.state?.selectedSkus
  ).toBeUndefined();
});
