import { expect, it } from 'vitest';
import { shoppingTurnFixture } from './orchestrate-shopping-turn.test-support';

const { mock, plan, target, prior, request, orchestrateShoppingTurn } =
  shoppingTurnFixture;
it('applies a new limit even if the hardware change fails', async () => {
  const budget = { amount: 300000, currency: 'NGN', exclusive: false };
  mock.plan.mockResolvedValue({
    ...plan,
    targets: [
      {
        ...target,
        reference: 0,
        storage: [512],
        budget: { ...budget, amount: 550000 },
      },
    ],
  });
  const result = await orchestrateShoppingTurn({
    ...request('Make it 512GB under ₦550,000.'),
    prior: { ...prior, targets: [{ ...target, budget }] },
  });
  expect(result?.state?.targets[0].storage).toEqual([128]);
  expect(result?.state?.targets[0].budget?.amount).not.toBe(300000);
  expect(
    result?.state?.targets[0].budget?.amount ?? result?.state?.budget?.amount
  ).toBe(550000);
});
it.each([
  0, 1,
])('checks a new selection after narrowing the choice with reference %i', async (reference) => {
  const active = { ...target, colors: [], storage: [] };
  const latest = 'Can I get yellow with 256GB used instead?';
  mock.plan.mockResolvedValue({
    ...plan,
    targets: [
      {
        ...active,
        reference,
        storage: [256],
        colors: ['yellow'],
        conditions: ['used'],
      },
    ],
  });
  const result = await orchestrateShoppingTurn({
    ...request(latest),
    prior: { ...prior, targets: [active] },
    messages: [
      { role: 'user', content: 'How much is an iPhone 15?' },
      {
        role: 'assistant',
        content:
          'The iPhone 15 starts at ₦244,318.19. Choose Options to see all colours and storage sizes.',
      },
      { role: 'user', content: 'What about purple 512GB?' },
      {
        role: 'assistant',
        content:
          'iPhone 15 (512 GB, purple). This combination isn’t listed. Available storage: 64 GB, 128 GB, 256 GB.',
      },
      { role: 'user', content: latest },
    ],
  });
  expect(result?.reply.text).toContain('256 GB');
  expect(result?.reply.text).toContain('yellow');
  expect(result?.reply.text).toContain('used');
  expect(mock.snapshot).toHaveBeenCalled();
});

it.each([
  'What about purple 512GB?',
  'Can I get yellow with 512GB used instead?',
])('does not guess a new configuration when the model times out: %s', async (question) => {
  mock.plan.mockResolvedValue(null);
  const result = await orchestrateShoppingTurn(request(question));
  expect(mock.snapshot).not.toHaveBeenCalled();
  expect(result?.reply.text).toContain('try again');
  expect(result?.reply.events).toEqual([]);
  expect(result?.state?.targets).toEqual(prior.targets);
});
it('restores the referenced SKU if an unavailable request narrows a comparison', async () => {
  const selected = {
    productId: '22222222-2222-4222-8222-222222222222',
    variantId: crypto.randomUUID(),
  };
  mock.plan.mockResolvedValue({
    ...plan,
    targets: [
      {
        ...target,
        reference: 1,
        storage: [512],
        optionEvidence: { storage: 'I prefer 512GB' },
      },
    ],
    budget: { amount: 600000, exclusive: false, currency: 'NGN' },
  });
  const result = await orchestrateShoppingTurn({
    ...request('For the second one, I prefer 512GB. My budget is ₦600,000.'),
    prior: {
      ...prior,
      targets: [{ ...target, model: 'iphone 14' }, target],
      productIds: [crypto.randomUUID(), selected.productId],
      selectedSkus: [null, selected],
    },
  });
  expect(result?.reply.unavailableConfiguration).toBe(true);
  expect(result?.reply.text).toContain('512 GB');
  expect(result?.state?.targets).toMatchObject([
    { model: 'iphone 15', storage: [128] },
  ]);
  expect(result?.state?.selectedSkus).toEqual([selected]);
  expect(result?.state?.productIds).toEqual([selected.productId]);
  expect(
    result?.state?.budget?.amount ?? result?.state?.targets[0].budget?.amount
  ).toBe(600000);
});
