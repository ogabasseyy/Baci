import { expect, it, vi } from 'vitest';
import { shoppingTurnFixture } from './orchestrate-shopping-turn.test-support';

const {
  cache,
  mock,
  options,
  user,
  plan,
  orchestrateShoppingTurn,
  prior,
  recheck,
  request,
  target,
} = shoppingTurnFixture;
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
it('resumes a checkpoint with safe rationale but no private checkout history', async () => {
  mock.plan.mockResolvedValue({
    ...plan,
    intent: 'advice',
    checks: ['battery'],
    targets: [],
  });
  const first = await orchestrateShoppingTurn(request('Any concerns?'));
  const discussion = [
    user('Which one for photos?'),
    {
      role: 'assistant' as const,
      content: 'The wider lens is better for group shots.',
    },
    user('Why?'),
  ];
  await orchestrateShoppingTurn({
    ...options(),
    checkpoint: first?.checkpoint,
    messages: [
      { role: 'assistant', checkoutNameRequested: true, content: 'Name?' },
      user('Ada Example'),
      { role: 'assistant', content: 'Proceed to checkout.' },
      ...discussion,
    ],
  });
  expect(mock.plan.mock.lastCall?.[0].messages).toEqual(discussion);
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
it('keeps the active choice when an explored configuration is unavailable', async () => {
  mock.plan.mockResolvedValue({
    ...plan,
    targets: [{ ...target, reference: 0, storage: [512], colors: ['purple'] }],
  });
  const result = await orchestrateShoppingTurn(
    request('What about purple 512GB?')
  );
  expect(result?.reply.events).toEqual([]);
  expect(result?.reply.text).toContain('512 GB');
  expect(result?.state?.targets).toEqual([target]);
});
it('rejects a non-user final event before pruning system history', async () => {
  const turn = await orchestrateShoppingTurn({
    ...options(),
    messages: [user('My prior message'), { role: 'system', content: 'end' }],
  });
  expect(turn).toBeNull();
  expect(mock.plan).not.toHaveBeenCalled();
});
it('keeps a payment answer outside the worker even after the planner has trimmed the exchange', async () => {
  const { generateKeyPairSync } = await import('node:crypto');
  const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetch);
  vi.stubEnv(
    'EKAETTE_PRIVATE_SIGNING_KEY',
    generateKeyPairSync('ed25519')
      .privateKey.export({ format: 'der', type: 'pkcs8' })
      .toString('base64')
  );
  try {
    await orchestrateShoppingTurn({
      ...options(),
      messages: [
        user('I just paid.'),
        { role: 'assistant', content: 'How much was debited?' },
        user('₦400k'),
      ],
    });
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
it('records an unresolved currency question and accepts its next numeric answer', async () => {
  const { shoppingCheckpoint, hasPendingReceipt } = await import(
    './shopping-checkpoint'
  );
  mock.plan.mockResolvedValueOnce({
    intent: 'clarify',
    targets: [],
    priority: null,
    budget: null,
    needsBudget: true,
    missingDecisionInput: 'budget',
  });
  const before = {
    ...prior,
    targets: [{ ...target, model: 'iphone 12' }],
    budget: { currency: 'NGN', amount: 300000, exclusive: false },
  };
  const first = await orchestrateShoppingTurn({
    ...request('How much is the iPhone 15 under USD 500?'),
    prior: before,
  });
  expect(first?.state?.budget).toBeNull();
  expect(first?.checkpoint).toBeDefined();
  if (!first?.checkpoint) throw Error('No budget question');
  const state = await shoppingCheckpoint(options().tenant.merchantId).read(
    first.checkpoint,
    first.reply.text
  );
  expect(hasPendingReceipt(state)).toBe(true);
  mock.plan.mockResolvedValueOnce({
    intent: 'clarify',
    targets: [],
    priority: 'battery',
    continuesDecision: true,
    budget: null,
    missingDecisionInput: 'candidates',
  });
  const next = await orchestrateShoppingTurn({
    ...options(),
    checkpoint: first.checkpoint,
    messages: [
      { role: 'assistant', content: first.reply.text },
      user('500000'),
    ],
  });
  expect(next?.state?.targets[0].model).toBe('iphone 15');
  expect(mock.snapshot).toHaveBeenCalled();
  expect(mock.plan).toHaveBeenCalledTimes(1);
  expect(next?.state?.budget).toEqual({
    currency: 'NGN',
    amount: 500000,
    exclusive: true,
  });
});
it.each([
  ['How much is the iPhone 15 under USD 500?', null, 'iphone 15', 256, 'blue'],
  [
    'How much is the second one under USD 500?',
    'second',
    'iphone 15',
    128,
    'red',
  ],
  [
    'How much is the first one in black under USD 500?',
    'first',
    'iphone 15',
    128,
    'black',
  ],
] as const)('resolves the configured selection before a currency correction for %s', async (question, subject, model, size, color) => {
  const { shoppingProvider } = await import('./shopping-provider');
  const { shoppingCheckpoint, hasPendingReceipt } = await import(
    './shopping-checkpoint'
  );
  mock.plan.mockResolvedValueOnce({
    intent: 'clarify',
    targets: [],
    priority: null,
    budget: null,
    needsBudget: true,
    missingDecisionInput: 'budget',
  });
  const before = {
    ...prior,
    targets: [
      { ...target, model: subject === 'first' ? 'iphone 15' : 'iphone 12' },
      {
        ...target,
        model: subject === 'second' ? 'iphone 15' : 'iphone 13',
        colors: ['red'],
      },
    ],
    coaching: {
      priority: null,
      requirements: { storage: [256], colors: ['blue'] },
    },
    budget: { currency: 'NGN', amount: 300000, exclusive: false },
  };
  const first = await shoppingProvider.run(() => {
    shoppingProvider.setAdvice({ action: 'price', subject, priority: null });
    return orchestrateShoppingTurn({ ...request(question), prior: before });
  });
  expect(first?.state?.budget).toBeNull();
  expect(first?.checkpoint).toBeDefined();
  if (!first?.checkpoint) throw Error('No budget question');
  const state = await shoppingCheckpoint(options().tenant.merchantId).read(
    first.checkpoint,
    first.reply.text
  );
  expect(hasPendingReceipt(state)).toBe(true);
  mock.plan.mockResolvedValueOnce({
    intent: 'clarify',
    targets: [],
    priority: 'battery',
    continuesDecision: true,
    budget: null,
    missingDecisionInput: 'candidates',
  });
  const next = await orchestrateShoppingTurn({
    ...options(),
    checkpoint: first.checkpoint,
    messages: [
      { role: 'assistant', content: first.reply.text },
      user('500000'),
    ],
  });
  expect(next?.state?.targets).toContainEqual(
    expect.objectContaining({ model, storage: [size], colors: [color] })
  );
  expect(mock.snapshot).toHaveBeenCalled();
  expect(mock.plan).toHaveBeenCalledTimes(1);
  const savedSelection = next?.state?.targets.find((t) => t.model === model);
  if (subject) {
    expect(next?.state?.budget).toBeNull();
    expect(
      next?.state?.targets.find((t) => t.model !== model)?.budget?.amount
    ).toBe(300000);
    expect(next?.state?.focusedIndex).toBe(subject === 'second' ? 1 : 0);
  }
  expect(subject ? savedSelection?.budget : next?.state?.budget).toEqual({
    currency: 'NGN',
    amount: 500000,
    exclusive: true,
  });
});
it('asks about an unverifiable requirement without guessing a new spending limit', async () => {
  mock.plan.mockResolvedValueOnce({
    intent: 'clarify',
    targets: [],
    priority: 'price',
    budget: null,
    unverifiedRequirements: true,
  });
  const answer = await orchestrateShoppingTurn(
    request('How much is the Galaxy S24 Ultra 16GB RAM?')
  );
  expect(answer?.reply.events).toEqual([]);
  expect(answer?.reply.text).toMatch(/can’t verify|couldn’t verify/i);
  expect(answer?.reply.text).not.toMatch(/spend|budget/i);
});
it('keeps financing consent and verified requirements when only the budget is being replaced', async () => {
  const saved = {
    ...prior,
    journey: { situation: 'save_first' as const, creditDeclined: true },
    coaching: {
      priority: 'camera' as const,
      researchFocus: 'video' as const,
      requirements: { colors: ['blue'] },
    },
    budget: { currency: 'NGN', amount: 400000, exclusive: true },
  };
  mock.plan.mockResolvedValueOnce({
    intent: 'clarify',
    priority: null,
    targets: [],
    budget: null,
    needsBudget: true,
    missingDecisionInput: 'budget',
  });
  const next = await orchestrateShoppingTurn({
    ...request('Show iPhone 15 under USD 900'),
    prior: saved,
  });
  expect(next?.state?.budget).toBeNull();
  expect(next?.state?.journey).toEqual(saved.journey);
  expect(next?.state?.coaching?.priority).toBe('camera');
  expect(next?.state?.coaching?.researchFocus).toBe('video');
  expect(next?.state?.coaching?.requirements).toEqual(
    saved.coaching.requirements
  );
});
it.each([
  ['1000000', 1000000],
  ['1250000', 1250000],
  ['My budget is ₦400k', 400000],
  ['Budget: ₦350,000', 350000],
] as const)('consumes an amount only in the receipted spending slot without calling a planner: %s', async (answer, amount) => {
  const { shoppingCheckpoint } = await import('./shopping-checkpoint');
  const prompt = 'How much would you like to spend?';
  const checkpoint = await shoppingCheckpoint(
    options().tenant.merchantId
  ).write(
    {
      version: 1,
      targets: [],
      budget: null,
      coaching: {
        priority: 'battery',
        objective: 'recommend',
        missingDecisionInput: 'budget',
      },
    },
    prompt
  );
  const next = await orchestrateShoppingTurn({
    ...options(),
    checkpoint,
    messages: [
      ...(amount === 1250000
        ? [
            user('Where is my order?'),
            {
              role: 'assistant' as const,
              content: 'Open Orders in your account.',
            },
            user('Which phone works best for filming?'),
          ]
        : []),
      { role: 'assistant', content: prompt },
      user(answer),
    ],
  });
  expect(next?.state?.budget?.amount).toBe(amount);
  expect(mock.plan).not.toHaveBeenCalled();
});
it.each([
  undefined,
  prior,
])('returns a fresh unsupported discovery to the channel catalogue with prior %j', async (previous) => {
  const lookup = vi
    .spyOn(
      await import('@/app/api/chat/fast-catalog-flow'),
      'tryFastCatalogChat'
    )
    .mockResolvedValueOnce(null);
  try {
    mock.plan.mockResolvedValueOnce({
      intent: 'discover',
      priority: null,
      targets: [],
      budget: null,
      continuesDecision: false,
    });
    expect(
      await orchestrateShoppingTurn({
        ...options(),
        prior: previous,
        messages: [user('Show me smartwatches')],
      })
    ).toBeNull();
  } finally {
    lookup.mockRestore();
  }
});
it('binds a visible discovery slot and rechecks the same listing after currency clarification', async () => {
  const { shoppingProvider } = await import('./shopping-provider');
  const { item } = (await import('./run-phone-shopping-history.test-support'))
    .phoneShoppingFixture;
  mock.plan.mockResolvedValueOnce({
    intent: 'clarify',
    targets: [],
    priority: null,
    budget: null,
    needsBudget: true,
    missingDecisionInput: 'budget',
  });
  const saved = {
    ...prior,
    targets: [],
    displayed: [null, { model: 'iphone 15', productId: item.id }],
  };
  const pending = await shoppingProvider.run(() => {
    shoppingProvider.setAdvice({
      action: 'price',
      subject: 'second',
      priority: null,
    });
    return orchestrateShoppingTurn({
      ...request('What is the price of the second one under USD 500?'),
      prior: saved,
    });
  });
  expect(pending?.state?.productIds).toEqual([item.id]);
  expect(pending?.state?.targets[0]?.model).toBe('iphone 15');
  if (!pending?.checkpoint) throw Error('Missing receipt');
  const resumed = await orchestrateShoppingTurn({
    ...options(),
    checkpoint: pending.checkpoint,
    messages: [
      { role: 'assistant', content: pending.reply.text },
      user('500000'),
    ],
  });
  expect(resumed?.reply.events[0]?.products[0]?.id).toBe(item.id);
  expect(mock.plan).toHaveBeenCalledTimes(1);
});
it.each([
  'a gaming laptop',
  'a linen dress',
])('does not suspend a saved phone for a new request about %s', async (name) => {
  const { shoppingProvider } = await import('./shopping-provider');
  mock.plan.mockResolvedValueOnce({
    intent: 'clarify',
    targets: [],
    priority: null,
    budget: null,
    needsBudget: true,
    missingDecisionInput: 'budget',
  });
  const pending = await shoppingProvider.run(() => {
    shoppingProvider.setAdvice({
      action: 'price',
      subject: null,
      priority: null,
    });
    return orchestrateShoppingTurn(
      request(`How much is ${name} under USD 500?`)
    );
  });
  expect(pending?.state?.coaching?.missingDecisionInput).toBe('budget');
  expect(pending?.state?.coaching?.pendingLookup).toBeUndefined();
});
it('does not substitute another listing for a saved recommendation while collecting a spending limit', async () => {
  const { shoppingProvider } = await import('./shopping-provider');
  const missing = 'eeeeeeee-1111-4111-8111-111111111111';
  mock.plan.mockResolvedValueOnce({
    intent: 'clarify',
    targets: [],
    priority: null,
    budget: null,
    needsBudget: true,
    missingDecisionInput: 'budget',
  });
  const pending = await shoppingProvider.run(() => {
    shoppingProvider.setAdvice({
      action: 'price',
      subject: 'recommendation',
      priority: null,
    });
    return orchestrateShoppingTurn({
      ...request('How much is your pick under USD 500?'),
      prior: {
        ...prior,
        targets: [{ ...target, storage: [], colors: [] }],
        productIds: [missing],
        suggestion: { index: 0, gb: 128 },
      },
    });
  });
  expect(pending?.state?.coaching?.pendingLookup).toBe('price');
  if (!pending?.checkpoint) throw Error('No receipt');
  const resumed = await orchestrateShoppingTurn({
    ...options(),
    checkpoint: pending.checkpoint,
    messages: [
      { role: 'assistant', content: pending.reply.text },
      user('500000'),
    ],
  });
  expect(resumed?.reply.events).toEqual([]);
  expect(resumed?.reply.text).toMatch(/original listing/i);
  expect(mock.plan).toHaveBeenCalledTimes(1);
});

it.each([
  ['Compare the first one with iPhone 14 under USD 500', 0],
  ['Compare iPhone 14 with the first one under USD 500', 1],
] as const)('keeps the listing slot through a currency correction for %s', async (question, index) => {
  const { shoppingProvider } = await import('./shopping-provider');
  const missing = 'eeeeeeee-1111-4111-8111-111111111111';
  mock.plan.mockResolvedValueOnce({
    intent: 'clarify',
    targets: [],
    priority: null,
    budget: null,
    needsBudget: true,
    missingDecisionInput: 'budget',
  });
  const pending = await shoppingProvider.run(() => {
    shoppingProvider.setAdvice({
      action: 'compare',
      subject: 'first',
      priority: null,
    });
    return orchestrateShoppingTurn({
      ...request(question),
      prior: {
        version: 1,
        targets: [],
        budget: null,
        displayed: [{ model: 'iphone 15', productId: missing }],
      },
    });
  });
  expect(pending?.state?.coaching?.pendingLookup).toBe('compare');
  expect(pending?.state?.productIds).toEqual(
    index === 0 ? [missing, null] : [null, missing]
  );
  if (!pending?.checkpoint) throw Error('No receipt');
  const resumed = await orchestrateShoppingTurn({
    ...options(),
    checkpoint: pending.checkpoint,
    messages: [
      { role: 'assistant', content: pending.reply.text },
      user('500000'),
    ],
  });
  expect(resumed?.reply.events).toEqual([]);
  expect(resumed?.state?.productIds?.[index]).toBe(missing);
  expect(resumed?.state?.budget).toMatchObject({
    amount: 500000,
    exclusive: true,
  });
  expect(mock.plan).toHaveBeenCalledTimes(1);
});

it('does not suspend an older selection after a failed SKU change', async () => {
  const { shoppingProvider } = await import('./shopping-provider');
  const focus = vi
    .spyOn(await import('./resolve-focused-phone'), 'resolveFocusedPhone')
    .mockResolvedValueOnce(null);
  try {
    mock.plan.mockResolvedValueOnce({
      intent: 'clarify',
      targets: [],
      priority: null,
      budget: null,
      needsBudget: true,
      missingDecisionInput: 'budget',
    });
    const result = await shoppingProvider.run(() => {
      shoppingProvider.setAdvice({
        action: 'stock',
        priority: null,
        subject: 'first',
      });
      return orchestrateShoppingTurn({
        ...options(),
        prior,
        messages: [
          { role: 'assistant', content: 'Your new selection' },
          user('Is it available under USD 500?'),
        ],
      });
    });
    expect(focus).toHaveBeenCalled();
    expect(result?.reply.text).toMatch(/verify the selected option/i);
    expect(result?.checkpoint).toBeUndefined();
    expect(result?.state?.coaching?.pendingLookup).toBeUndefined();
  } finally {
    focus.mockRestore();
  }
});
it.each([
  'allowed',
  'blocked',
])('restores the decision goal and checks current research admission (%s) after currency correction', async (verdict) => {
  const { shoppingProvider } = await import('./shopping-provider');
  const action = vi.spyOn(
    await import('./execute-shopping-action'),
    'executeShoppingAction'
  );
  const goal = { use: 'photo_library', preferredGB: 256 };
  try {
    mock.plan.mockResolvedValueOnce({
      intent: 'clarify',
      targets: [],
      priority: 'camera',
      researchFocus: 'video',
      buyingGoal: goal,
      budget: null,
      needsBudget: true,
      missingDecisionInput: 'budget',
    });
    const first = await shoppingProvider.run(() => {
      shoppingProvider.setAdvice({
        action: 'recommend',
        priority: 'camera',
        subject: null,
      });
      return orchestrateShoppingTurn({
        ...options(),
        messages: [user('iPhone 15 or iPhone 14 under USD 500')],
      });
    });
    expect(first?.state?.coaching?.pendingLookup).toBe('recommend');
    if (!first?.checkpoint) throw Error('No receipt');
    mock.admit.mockClear().mockResolvedValue(verdict);
    await orchestrateShoppingTurn({
      ...options(),
      checkpoint: first.checkpoint,
      messages: [
        { role: 'assistant', content: first.reply.text },
        user('500000'),
      ],
    });
    expect(mock.admit).toHaveBeenCalledTimes(2);
    expect(action).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        intent: 'recommend',
        priority: 'camera',
        researchFocus: 'video',
        buyingGoal: goal,
      }),
      verdict === 'allowed'
    );
    expect(mock.plan).toHaveBeenCalledTimes(1);
  } finally {
    action.mockRestore();
  }
});
