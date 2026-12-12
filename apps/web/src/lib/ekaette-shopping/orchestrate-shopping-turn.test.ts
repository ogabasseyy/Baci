import { beforeEach, expect, it, vi } from 'vitest';
import { phoneShoppingFixture } from './run-phone-shopping-history.test-support';

const { orchestrateShoppingTurn } = await import('./orchestrate-shopping-turn');
const { mock, options, user, plan } = phoneShoppingFixture;
const cache = vi.hoisted(() => new Map<string, unknown>());
vi.mock('@/lib/redis', () => ({
  getRedis: () => ({
    get: async (key: string) => cache.get(key),
    set: async (
      key: string,
      value: unknown,
      opts: { ex: number; nx: boolean }
    ) => {
      expect(opts).toMatchObject({ ex: 1800, nx: true });
      cache.set(key, value);
      return 'OK';
    },
  }),
}));
beforeEach(() => cache.clear());
const target = {
  ...plan.targets[0],
  model: 'iphone 15',
  colors: ['blue'],
  storage: [128],
};
const prior = { version: 1 as const, targets: [target], budget: null };
const request = (q: string) => ({ ...options(), messages: [user(q)], prior });
it.each([
  'Any red flags when buying it secondhand?',
  'What would make you walk away?',
  'Anything I should inspect before taking it home?',
])('uses the meaning of %s without overwriting the finish', async (q) => {
  mock.plan.mockResolvedValue({
    ...plan,
    intent: 'advice',
    checks: ['activation', 'battery'],
    targets: [],
    priority: null,
  });
  const result = await orchestrateShoppingTurn(request(q));
  expect(mock.plan).toHaveBeenCalledOnce();
  expect(result?.reply.text).toMatch(/activation|account/i);
  expect(result?.reply.text).not.toMatch(/in stock|₦|—/);
  expect(result?.state?.targets).toEqual([target]);
  expect(mock.snapshot).not.toHaveBeenCalled();
});
it('restores a server checkpoint and never reuses it for another merchant', async () => {
  mock.plan.mockResolvedValue({
    ...plan,
    intent: 'advice',
    checks: ['battery'],
    targets: [],
    priority: null,
  });
  const first = await orchestrateShoppingTurn(
    request('What should I inspect?')
  );
  expect(first?.checkpoint).toMatch(/^ek1\./);
  const next = {
    ...options(),
    messages: [user('Would you trust this one?')],
    checkpoint: first?.checkpoint,
  };
  const result = await orchestrateShoppingTurn(next);
  expect(result?.state).toEqual(prior);
  expect(result?.checkpoint).not.toBe(first?.checkpoint);
  expect(JSON.stringify(mock.plan.mock.lastCall)).not.toContain('ek1.');
  await orchestrateShoppingTurn({
    ...next,
    tenant: { ...next.tenant, merchantId: 'another' },
  });
  expect(mock.plan.mock.lastCall?.[0].prior).toBeUndefined();
});
it('uses a single paid plan for a stock question and keeps the exact verified product', async () => {
  const result = await orchestrateShoppingTurn({
    ...options(),
    messages: [user('How much is an iPhone 15?')],
  });
  expect(mock.plan).toHaveBeenCalledOnce();
  expect(mock.admit).toHaveBeenCalledTimes(2);
  expect(result?.reply.text).toContain('₦450,000');
  expect(result?.state?.productIds).toEqual([
    result?.reply.events[0].products[0].id,
  ]);
});
it('does not turn a semantic topic switch into a phone lookup', async () => {
  mock.plan.mockResolvedValue({ ...plan, intent: 'other', targets: [] });
  expect(
    await orchestrateShoppingTurn(
      request('Can you help me arrange some flowers?')
    )
  ).toBeNull();
  expect(mock.snapshot).not.toHaveBeenCalled();
});
it('keeps payment and personal information out of the planner', async () => {
  await orchestrateShoppingTurn(request('My email is buyer@example.com'));
  await orchestrateShoppingTurn(request('My account number is 0123456789'));
  expect(mock.plan).not.toHaveBeenCalled();
  expect(cache.size).toBe(0);
});

it('keeps a pair when the model guesses a single phone for an ambiguous pronoun', async () => {
  const pair = {
    ...prior,
    targets: [target, { ...target, model: 'iphone 13' }],
  };
  const result = await orchestrateShoppingTurn({
    ...request('How much is it?'),
    prior: pair,
  });
  expect(result?.reply.text).toMatch(/which phone/i);
  expect(result?.state).toEqual(pair);
});
it('does not let a mentioned colour override a retained choice', async () => {
  mock.plan.mockResolvedValue({
    ...plan,
    targets: [{ ...target, reference: 0 }],
  });
  const result = await orchestrateShoppingTurn(
    request('My last phone was red. Is it still available?')
  );
  expect(result?.state?.targets[0].colors).toEqual(['blue']);
});
it('uses a confirmed checkpoint for retry on a failed catalog read', async () => {
  mock.plan.mockResolvedValueOnce({
    ...plan,
    intent: 'advice',
    checks: ['battery'],
    targets: [],
  });
  const first = await orchestrateShoppingTurn(request('Any red flags?'));
  mock.snapshot.mockRejectedValueOnce(new Error('offline'));
  const next = await orchestrateShoppingTurn({
    ...options(),
    messages: [user('How much is it?')],
    checkpoint: first?.checkpoint,
  });
  expect(next?.state?.targets[0].colors).toEqual(['blue']);
  expect(next?.reply.events).toEqual([]);
});

it('routes broader browsing through the shared read-only catalog tool', async () => {
  const tools = await import('@/app/api/chat/fast-catalog-flow');
  const catalog = vi.spyOn(tools, 'tryFastCatalogChat').mockResolvedValueOnce({
    text: 'Matching laptops',
    events: [],
    catalogChecked: true,
  });
  mock.plan.mockResolvedValueOnce({ ...plan, intent: 'discover', targets: [] });
  try {
    const result = await orchestrateShoppingTurn(
      request('Show me laptops instead')
    );
    expect(result?.reply.text).toBe('Matching laptops');
    expect(result?.state).toBeUndefined();
    expect(catalog).toHaveBeenCalledWith(
      expect.objectContaining({ tenant: options().tenant })
    );
  } finally {
    catalog.mockRestore();
  }
});
it('does not give the planner client-supplied checkpoint references', async () => {
  const token = 'ek1.02020202-2222-4444-8888-123456789012';
  await orchestrateShoppingTurn({
    ...request('Would you recommend this?'),
    prior: { ...prior, checkpoint: token },
  });
  expect(mock.plan.mock.lastCall?.[0].prior).toBeUndefined();
});
it('does not send a checkout name or its answer to the planner', async () => {
  await orchestrateShoppingTurn({
    ...options(),
    messages: [
      {
        role: 'assistant',
        checkoutNameRequested: true,
        content: 'Continue here',
      },
      user('Ada Example'),
    ],
  });
  expect(mock.plan).not.toHaveBeenCalled();
});
it('sends only current text and verified preference data when resuming a checkpoint', async () => {
  mock.plan.mockResolvedValue({
    ...plan,
    intent: 'advice',
    checks: ['battery'],
    targets: [],
  });
  const first = await orchestrateShoppingTurn(request('Any concerns?'));
  await orchestrateShoppingTurn({
    ...options(),
    checkpoint: first?.checkpoint,
    messages: [
      user('older conversation'),
      { role: 'assistant', content: 'older response' },
      user('What else?'),
    ],
  });
  expect(mock.plan.mock.lastCall?.[0].messages).toEqual([user('What else?')]);
});
it('does not carry a previous priority into a new product', async () => {
  mock.plan.mockResolvedValue({ ...plan, priority: null });
  const result = await orchestrateShoppingTurn({
    ...request('How much for iPhone 15?'),
    prior: {
      ...prior,
      targets: [{ ...target, model: 'iphone 11' }],
      priority: 'camera',
    },
  });
  expect(result?.checkpoint).toBeTruthy();
  expect([...cache.values()].at(-1)).not.toHaveProperty('priority', 'camera');
});
const recheck = {
  intent: 'recheck',
  targets: [],
  budget: null,
  priority: 'stock',
  selectionIndex: 0,
};
it.each([
  'Is my original choice still available?',
  'I use a red case. Is my original choice still available?',
  'The one we settled on nko?',
  'What would that exact setup set me back today?',
  'How much for what I picked before the comparison?',
])('checks the saved selection regardless of how it was referenced: %s', async (question) => {
  mock.plan.mockResolvedValue(recheck);
  const result = await orchestrateShoppingTurn(request(question));
  expect(mock.snapshot).toHaveBeenCalledOnce();
  expect(result?.state?.targets[0]).toMatchObject({
    model: 'iphone 15',
    colors: ['blue'],
    storage: [128],
  });
});
it.each([
  'Under 350k. Is it in stock?',
  'Compare with the iPhone X.',
  'I need it unlocked.',
  'It must be new.',
  'Make it 256GB.',
])('never silently drops a changed requirement on a mistaken recheck: %s', async (text) => {
  mock.plan.mockResolvedValue(recheck);
  const result = await orchestrateShoppingTurn(request(text));
  expect(result?.reply.events).toEqual([]);
  expect(result?.state).toEqual(prior);
  expect(mock.snapshot).not.toHaveBeenCalled();
});
it('asks before resolving an invalid or ambiguous reference', async () => {
  mock.plan.mockResolvedValue({ ...recheck, selectionIndex: undefined });
  const pair = {
    ...prior,
    targets: [target, { ...target, model: 'iphone 13' }],
  };
  const result = await orchestrateShoppingTurn({
    ...request('Still available?'),
    prior: pair,
  });
  expect(result?.reply.text).toMatch(/which phone/i);
  expect(result?.state).toEqual(pair);
  expect(mock.snapshot).not.toHaveBeenCalled();
});
it('applies a spoken budget when the model and a monetary value agree', async () => {
  mock.plan.mockResolvedValue({
    ...plan,
    targets: [{ ...target, reference: 0 }],
    budget: { currency: 'NGN', amount: 300000, exclusive: false },
  });
  const result = await orchestrateShoppingTurn(
    request('I no wan pass 300k. How much be the blue one?')
  );
  expect(result?.state?.budget?.amount).toBe(300000);
  expect(result?.reply.events).toEqual([]);
});
it('never silently rechecks an unbounded selection when the shopper supplied a monetary amount', async () => {
  mock.plan.mockResolvedValue(recheck);
  const result = await orchestrateShoppingTurn(
    request('I no wan pass 300k. How much be the blue one?')
  );
  expect(mock.snapshot).not.toHaveBeenCalled();
  expect(result?.reply.events).toEqual([]);
});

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
  if (intent === 'checkout') {
    expect(result).toMatchObject({
      checkoutNameRequested: true,
      reply: { reply: expect.stringMatching(/first and last name/) },
    });
  } else expect(result).not.toHaveProperty('checkoutNameRequested');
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
