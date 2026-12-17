import { expect, it } from 'vitest';
import { proposedActionSchema } from '@/schemas/ekaette-proposed-action';
import { asShoppingOperation } from './as-shopping-operation';
import { shoppingTurnFixture } from './orchestrate-shopping-turn.test-support';

const { mock, prior, request, recheck, plan, orchestrateShoppingTurn } =
  shoppingTurnFixture;
it.each([
  'My old phone had 256GB. Is your pick still in stock?',
  'I used to own an iPhone 12. How much is my saved one?',
  'My last phone was ₦200,000. Is this one still available?',
])('does not re-interpret incidental data after a structured saved read: %s', async (text) => {
  mock.plan.mockResolvedValue({ ...recheck, readAnchor: 'saved' });
  const result = await orchestrateShoppingTurn(request(text));
  expect(mock.snapshot).toHaveBeenCalledOnce();
  expect(result?.state?.targets).toEqual(prior.targets);
});
it.each([
  { clearBudget: true },
  { needsBudget: true },
  { readAnchor: 'focus', selectionIndex: 1 },
  { readAnchor: 'recommendation' },
])('rejects contradictory read operations %j', async (fields) => {
  mock.plan.mockResolvedValue({ ...recheck, readAnchor: 'saved', ...fields });
  const result = await orchestrateShoppingTurn(request('Is it available?'));
  expect(mock.snapshot).not.toHaveBeenCalled();
  expect(result?.state).toEqual(prior);
});
it('keeps equal amounts separate through tighten and restore edits', async () => {
  const budget = { amount: 500000, currency: 'NGN', exclusive: false };
  const pair = ['iphone 15', 'iphone 13'].map((model, index) => ({
    ...plan.targets[0],
    model,
    budget: { ...budget, exclusive: index === 1 },
  }));
  const targets = pair.map(({ model }, reference) => ({
    ...plan.targets[0],
    model,
    anchor: 'saved',
    reference,
  }));
  const run = (comparator: string) => ({
    ...plan,
    intent: 'compare',
    targets: [{ ...targets[0], comparator }, targets[1]],
  });
  mock.plan
    .mockResolvedValueOnce(run('strict'))
    .mockResolvedValueOnce(run('restore'));
  const strict = await orchestrateShoppingTurn({
    ...request('First one strictly under the previous limit.'),
    prior: { ...prior, targets: pair },
  });
  expect(strict?.state?.targets.map((t) => t.budget?.exclusive)).toEqual([
    true,
    true,
  ]);
  const restored = await orchestrateShoppingTurn({
    ...request('Restore the initial limits.'),
    prior: strict?.state,
  });
  expect(restored?.state?.targets.map((t) => t.budget?.exclusive)).toEqual([
    false,
    true,
  ]);
});

it.each([
  'Under 350k. Is it in stock?',
  'Compare with the iPhone X.',
  'I need it unlocked.',
  'It must be new.',
  'Make it 256GB.',
  'I no wan pass 300k. How much be the blue one?',
])('does not assume an unqualified empty edit is an unchanged read: %s', async (text) => {
  const proposed = proposedActionSchema.parse({
    ...plan,
    priority: 'stock',
    targets: [{ ...plan.targets[0], anchor: 'saved', reference: 0 }],
  });
  mock.plan.mockResolvedValue(asShoppingOperation(proposed, prior));
  const result = await orchestrateShoppingTurn(request(text));
  expect(mock.snapshot).not.toHaveBeenCalled();
  expect(result?.reply.events).toEqual([]);
  expect(result?.state).toEqual(prior);
});
