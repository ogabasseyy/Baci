import { expect, it } from 'vitest';
import { shoppingTurnFixture } from './orchestrate-shopping-turn.test-support';

const {
  mock,
  options,
  user,
  plan,
  orchestrateShoppingTurn,
  prior,
  recheck,
  request,
} = shoppingTurnFixture;
it.each([
  ['handoff', 'Abeg give me somebody for your side'],
  ['orders', 'Cancel my order'],
  ['checkout', 'I’m ready to complete this purchase'],
  ['delivery', 'Will it reach Enugu tomorrow?'],
  ['payment_help', 'Can I pay in full?'],
] as const)('handles %s without losing the selection or searching products', async (intent, q) => {
  mock.plan.mockResolvedValue({ ...plan, intent, targets: [], priority: null });
  const result = await orchestrateShoppingTurn(request(q));
  expect(result?.service).toBe(intent);
  expect(result?.state).toEqual(prior);
  expect(result?.reply.events).toEqual([]);
  expect(result?.reply.text).not.toMatch(
    /—|has been cancelled|have transferred|is on the way/
  );
  expect(mock.snapshot).not.toHaveBeenCalled();
});
it.each([
  'orders',
  'checkout',
  'handoff',
] as const)('adapts %s for a pending Chatwoot conversation', async (intent) => {
  const { tryChatwootPhoneShopping } = await import(
    './try-chatwoot-phone-shopping'
  );
  mock.plan.mockResolvedValue({ ...plan, intent, targets: [], priority: null });
  const result = await tryChatwootPhoneShopping({
    ...options(),
    history: [],
    conversationId: 12,
    checkoutEnabled: true,
    question: 'Please help me with this',
  });
  expect(result).not.toHaveProperty('checkoutNameRequested');
  if (intent === 'checkout')
    expect(result).toMatchObject({
      reply: { reply: expect.stringMatching(/checkout/i) },
    });
  expect(result).toMatchObject({
    ok: true,
    reply: { needsHuman: intent === 'handoff' },
    ...(intent === 'handoff'
      ? {}
      : { suggestions: [intent === 'orders' ? 'orders' : 'review_checkout'] }),
  });
});
it('does not show disabled checkout controls', async () => {
  const { tryChatwootPhoneShopping } = await import(
    './try-chatwoot-phone-shopping'
  );
  mock.plan.mockResolvedValue({ ...plan, intent: 'checkout', targets: [] });
  const result = await tryChatwootPhoneShopping({
    ...options(),
    history: [],
    conversationId: 12,
    checkoutEnabled: false,
    question: 'Let me buy this',
  });
  expect(result).not.toHaveProperty('suggestions');
  expect(result).not.toHaveProperty('checkoutNameRequested');
});

it.each([
  'checkout',
  'delivery',
  'payment_help',
  'orders',
] as const)('resumes a verified selection across %s without replaying private messages', async (intent) => {
  mock.plan.mockResolvedValueOnce({
    ...plan,
    intent: 'advice',
    targets: [],
    checks: ['repairs'],
  });
  const first = await orchestrateShoppingTurn(
    request('What should I inspect?')
  );
  mock.plan.mockResolvedValueOnce({ ...plan, intent, targets: [] });
  const checkout = await orchestrateShoppingTurn({
    ...options(),
    messages: [user('Start checkout')],
    checkpoint: first?.checkpoint,
  });
  mock.plan.mockResolvedValueOnce(recheck);
  const last = user('Can I still get the one we picked?');
  await orchestrateShoppingTurn({
    ...options(),
    messages: [
      user('Start checkout'),
      { role: 'assistant', content: checkout?.reply.text ?? '' },
      last,
    ],
    checkpoint: checkout?.checkpoint,
  });
  expect(mock.plan.mock.lastCall?.[0]).toMatchObject({
    messages: [last],
    prior,
  });
});

it('can return to the first option after checking the second, even with no transcript', async () => {
  const pair = {
    ...prior,
    targets: [128, 256].map((storage) => ({
      ...prior.targets[0],
      storage: [storage],
    })),
  };
  mock.plan
    .mockResolvedValueOnce({ ...recheck, selectionIndex: 1 })
    .mockResolvedValueOnce(recheck);
  const second = await orchestrateShoppingTurn({
    ...request('Check the second one'),
    prior: pair,
  });
  const first = await orchestrateShoppingTurn({
    ...options(),
    checkpoint: second?.checkpoint,
    messages: [user('What about the first one?')],
  });
  expect(mock.plan.mock.lastCall?.[0].prior).toMatchObject({
    ...pair,
    focusedIndex: 1,
  });
  expect(first?.state).toMatchObject({ ...pair, focusedIndex: 0 });
  expect(mock.snapshot).toHaveBeenCalledTimes(2);
});

it('answers checkout prerequisites without initiating collection on either channel', async () => {
  const { tryChatwootPhoneShopping } = await import(
    './try-chatwoot-phone-shopping'
  );
  const question = 'Can I check out with an empty cart?';
  mock.plan.mockResolvedValue({
    ...plan,
    intent: 'checkout_help',
    targets: [],
    priority: null,
  });
  const result = await orchestrateShoppingTurn(request(question));
  expect(result?.service).toBe('checkout_help');
  expect(result?.reply.text).toMatch(/at least one item/i);
  expect(result?.state).toEqual(prior);
  const chat = await tryChatwootPhoneShopping({
    ...options(),
    history: [],
    conversationId: 12,
    checkoutEnabled: true,
    question,
  });
  expect(chat).toMatchObject({
    ok: true,
    reply: { reply: result?.reply.text, needsHuman: false },
  });
  expect(chat).not.toHaveProperty('checkoutNameRequested');
  expect(chat).not.toHaveProperty('suggestions');
});
it('routes wallet history to the account without selling a payment plan', async () => {
  mock.plan.mockResolvedValue({
    ...plan,
    intent: 'payment_help',
    paymentQuestion: 'wallet_activity',
    targets: [],
    priority: null,
  });
  const result = await orchestrateShoppingTurn(
    request('How do I check an existing wallet transaction?')
  );
  expect(result?.reply.text).toContain('Recent Transactions');
  expect(result?.state).toEqual(prior);
  expect(result?.reply.text).not.toMatch(/apply|instalments/i);
});
