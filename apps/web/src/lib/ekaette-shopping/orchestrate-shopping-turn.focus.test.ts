import { storefrontChatCardContext } from '@baci/shared/storefront';
import { expect, it, vi } from 'vitest';
import { shoppingTurnFixture } from './orchestrate-shopping-turn.test-support';
import { resolveFocusedPhone } from './resolve-focused-phone';
import { shoppingCheckpoint } from './shopping-checkpoint';

vi.mock('./resolve-focused-phone', () => ({
  resolveFocusedPhone: vi.fn(async () => null),
}));
const { mock, options, orchestrateShoppingTurn, user, recheck, plan, prior } =
  shoppingTurnFixture;
function run(q: string) {
  return orchestrateShoppingTurn({
    ...options(),
    prior,
    messages: [
      user('Show me the iPhone 15.'),
      { role: 'assistant', content: 'Check these options.' },
      user(q),
    ],
  });
}
it('allows service requests after a selected variant disappears', async () => {
  mock.plan.mockResolvedValue({
    ...plan,
    intent: 'orders',
    targets: [],
    priority: null,
  });
  const result = await run('Track my order');
  expect(result?.service).toBe('orders');
  expect(mock.snapshot).not.toHaveBeenCalled();
});
it('lets a shopper move to a new phone without reselecting an expired variant', async () => {
  mock.plan.mockResolvedValue({
    ...plan,
    targets: [{ ...plan.targets[0], model: 'iPhone 16' }],
  });
  const result = await run('Show me an iPhone 16 instead');
  expect(result?.state?.targets[0]?.model).toBe('iphone 16');
});
it('does not use a previous configuration as a substitute for a failed recheck', async () => {
  mock.plan.mockResolvedValue(recheck);
  const result = await run('Is it in stock?');
  expect(result?.reply.text).toContain('reopen Options');
  expect(result?.reply.events).toEqual([]);
  expect(mock.snapshot).not.toHaveBeenCalled();
});

it('returns a fresh checkpoint when a service request follows a changed selection', async () => {
  const store = shoppingCheckpoint(options().tenant.merchantId);
  const checkpoint = await store.write(prior);
  const selected = {
    ...prior,
    targets: [{ ...prior.targets[0], colors: ['yellow'] }],
  };
  vi.mocked(resolveFocusedPhone).mockResolvedValueOnce(selected);
  mock.plan.mockResolvedValue({
    ...plan,
    intent: 'orders',
    targets: [],
    priority: null,
  });
  const response = await orchestrateShoppingTurn({
    ...options(),
    checkpoint,
    messages: [
      { role: 'assistant', content: 'Selected' },
      user('Track my order'),
    ],
  });
  expect(response?.service).toBe('orders');
  expect(response?.checkpoint).not.toBe(checkpoint);
  expect(await store.read(response?.checkpoint)).toMatchObject(selected);
});

it.each([
  0, 1,
])('isolates a failed first SKU when checking comparison index %i', async (selectionIndex) => {
  const first = crypto.randomUUID();
  const other = '22222222-2222-4222-8222-222222222222';
  const comparison = {
    ...prior,
    targets: [{ ...prior.targets[0], model: 'iphone 14' }, prior.targets[0]],
    productIds: [first, other],
  };
  const content =
    'Phones' +
    storefrontChatCardContext.prefix +
    JSON.stringify([
      [
        {
          id: first,
          name: 'iPhone 14',
          focused: true,
          variantId: crypto.randomUUID(),
        },
      ],
    ]);
  mock.plan.mockResolvedValue({ ...recheck, selectionIndex });
  const result = await orchestrateShoppingTurn({
    ...options(),
    prior: comparison,
    messages: [
      user('Compare iPhone 14 and iPhone 15'),
      { role: 'assistant', content },
      user(
        selectionIndex
          ? 'Is the second phone in stock?'
          : 'Is the first phone in stock?'
      ),
    ],
  });
  if (selectionIndex) {
    expect(result?.reply.text).not.toContain('reopen Options');
    expect(mock.snapshot).toHaveBeenCalled();
  } else expect(result?.reply.text).toContain('reopen Options');
});
