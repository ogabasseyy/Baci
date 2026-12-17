import { beforeEach, expect, it, vi } from 'vitest';
import { proposedActionSchema } from '@/schemas/ekaette-proposed-action';
import { asShoppingOperation } from './as-shopping-operation';
import { shoppingTurnFixture } from './orchestrate-shopping-turn.test-support';

const { prior, request, orchestrateShoppingTurn, mock, plan, target } =
  shoppingTurnFixture;
const execute = vi.hoisted(() => vi.fn());
vi.mock('./execute-phone-shopping', () => ({ executePhoneShopping: execute }));
const first = '11111111-1111-4111-8111-111111111111';
const second = '22222222-2222-4222-8222-222222222222';
beforeEach(() => execute.mockReset());
it('binds the suggested listing even when the provider repeats the suggested size and condition', async () => {
  const saved = {
    ...prior,
    targets: [{ ...target, storage: [], conditions: [] }],
    productIds: [first],
    suggestion: { index: 0, gb: 128, condition: 'used' as const },
  };
  const proposed = proposedActionSchema.parse({
    ...plan,
    targets: [{ ...target, anchor: 'recommendation', conditions: ['used'] }],
  });
  mock.plan.mockResolvedValue(asShoppingOperation(proposed, saved));
  execute.mockResolvedValue({
    reply: {
      text: 'another listing',
      events: [],
      catalogChecked: true,
      targetProductIds: [second],
    },
    state: saved,
  });
  const result = await orchestrateShoppingTurn({
    ...request('How much for the one you suggested?'),
    prior: saved,
  });
  expect(execute.mock.calls[0]?.[1].productIdFor(0)).toBe(first);
  expect(result?.reply.text).not.toContain('another listing');
  expect(result?.state).toEqual(saved);
});
it('restores the focused configuration after a failed refinement of two listings of the same model', async () => {
  const saved = {
    ...prior,
    targets: [target, { ...target, storage: [256] }],
    productIds: [first, second],
    focusedIndex: 1,
  };
  const proposed = proposedActionSchema.parse({
    ...plan,
    targets: [{ ...target, anchor: 'focus', storage: [512] }],
  });
  mock.plan.mockResolvedValue(asShoppingOperation(proposed, saved));
  execute.mockResolvedValue({
    reply: { text: 'unavailable', events: [], unavailableConfiguration: true },
    state: { ...prior, targets: [{ ...target, storage: [512] }] },
  });
  const result = await orchestrateShoppingTurn({
    ...request('What about 512 GB?'),
    prior: saved,
  });
  expect(result?.state?.targets).toEqual([saved.targets[1]]);
  expect(result?.state?.productIds).toEqual([second]);
});
it('keeps a single suggestion and its listing when the catalog fails during a saved read', async () => {
  const saved = {
    ...prior,
    productIds: [first],
    suggestion: { index: 0, gb: 128 },
  };
  mock.plan.mockResolvedValue({
    intent: 'recheck',
    selectionIndex: 0,
    readAnchor: 'saved',
    priority: 'price',
    targets: [],
    budget: null,
  });
  execute.mockResolvedValue({
    reply: { text: 'Could not verify', events: [], catalogChecked: false },
    state: prior,
  });
  const result = await orchestrateShoppingTurn({
    ...request('How much for this one?'),
    prior: saved,
  });
  expect(result?.state).toEqual(saved);
});
