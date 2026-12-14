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
