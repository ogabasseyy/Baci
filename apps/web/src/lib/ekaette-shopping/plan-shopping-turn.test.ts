import { expect, it, vi } from 'vitest';
import { planShoppingTurn } from './plan-shopping-turn';

const mock = vi.hoisted(() => ({ generate: vi.fn(), providers: vi.fn() }));
vi.mock('@/ai/generate-object-with-chain', () => ({
  generateObjectWithChain: mock.generate,
}));
vi.mock('@/app/api/chat/ogabassey-model-providers', () => ({
  OGABASSEY_MODEL_PROVIDER_OPTIONS: {},
  getOgabasseyPreferredProviders: mock.providers,
}));

it('asks the model to update a bounded shopping state and excludes an earlier personal turn', async () => {
  const state = {
    version: 1 as const,
    targets: [
      { model: 'iphone 15', storage: [], colors: ['blue'], conditions: [] },
    ],
    budget: null,
  };
  const result = {
    intent: 'lookup',
    targets: [
      { ...state.targets[0], colors: [], anchor: 'saved', clear: ['colors'] },
    ],
    budget: null,
    priority: null,
  };
  mock.providers.mockReturnValue([{ name: 'openai:test' }]);
  mock.generate.mockResolvedValue({ object: result });
  await expect(
    planShoppingTurn({
      currency: 'NGN',
      messages: [
        { role: 'user', content: 'My email is shopper@example.invalid' },
        { role: 'user', content: 'Show me a blue iPhone 15' },
        { role: 'user', content: 'Any colour is fine now' },
      ],
      prior: state,
      timeoutMs: 3000,
    })
  ).resolves.toEqual(result);
  const call = mock.generate.mock.calls[0][0];
  expect(call.prompt).toContain('Any colour is fine now');
  expect(call.prompt).not.toContain('shopper@example.invalid');
});

it('plans an explanation from the prior rationale without copying stale catalog facts', async () => {
  mock.generate.mockClear();
  mock.providers.mockReturnValue([{ name: 'openai:test' }]);
  mock.generate.mockResolvedValue({ object: { intent: 'recommend' } });
  await planShoppingTurn({
    currency: 'NGN',
    messages: [
      { role: 'user', content: 'Compare iPhone 15 and Galaxy S24 for photos' },
      {
        role: 'assistant',
        content:
          'iPhone 15 — In stock, ₦750,000.\n\nThe wider lens works better for group photos. It was quoted at 500,000 NGN.',
      },
      { role: 'user', content: 'Why?' },
    ],
    timeoutMs: 3000,
  });
  const prompt = mock.generate.mock.calls[0][0].prompt;
  expect(prompt).toContain('The wider lens works better for group photos.');
  expect(prompt).not.toContain('750,000');
  expect(prompt).not.toContain('500,000');
  expect(prompt).not.toContain('In stock');
});

it('leaves routing to the existing fallback when generation fails', async () => {
  mock.providers.mockReturnValue([{ name: 'openai:test' }]);
  mock.generate.mockRejectedValueOnce(new Error('Provider unavailable'));
  await expect(
    planShoppingTurn({
      currency: 'NGN',
      messages: [{ role: 'user', content: 'How much is the iPhone 15?' }],
      timeoutMs: 3000,
    })
  ).resolves.toBeNull();
});

it('keeps checkpoint handles and internal product identifiers out of the model prompt', async () => {
  mock.generate.mockClear();
  mock.providers.mockReturnValue([{ name: 'openai:test' }]);
  mock.generate.mockResolvedValue({ object: { intent: 'other' } });
  const id = '02020202-2222-4444-8888-123456789012';
  await planShoppingTurn({
    currency: 'NGN',
    messages: [{ role: 'user', content: 'Why this phone?' }],
    prior: {
      version: 1,
      targets: [
        { model: 'iphone 15', colors: [], storage: [128], conditions: [] },
      ],
      budget: null,
      checkpoint: `ek1.${id}`,
      productIds: [id],
    },
    timeoutMs: 3000,
  });
  const prompt = mock.generate.mock.calls[0][0].prompt;
  expect(prompt).toContain('iphone 15');
  expect(prompt).not.toContain(id);
});
it('provides the actual decision schema to the JSON-only provider', async () => {
  mock.providers.mockReturnValue([{ name: 'openai:test' }]);
  mock.generate.mockResolvedValue({ object: { intent: 'other' } });
  await planShoppingTurn({
    currency: 'NGN',
    messages: [{ role: 'user', content: 'Which one?' }],
    timeoutMs: 3000,
  });
  const system = mock.generate.mock.lastCall?.[0].system;
  const schema = JSON.parse(system.split('\n').at(-1));
  expect(schema.properties.intent.enum).toContain('checkout_help');
  expect(schema.properties.targets.items.properties.storage.type).toBe('array');
  expect(schema.properties.intent.enum).toContain('lookup');
  expect(schema.properties.unitHealth.enum).toContain('question');
  expect(schema.properties.intent.enum).not.toContain('recheck');
  expect(schema.properties.readAnchor).toBeUndefined();
});
it('reconsiders a clarification when the shopper narrows a selection within the same deadline', async () => {
  const intent = 'clarify';
  mock.generate.mockClear();
  mock.providers.mockReturnValue([{ name: 'openai:test' }]);
  const target = {
    model: 'iphone 11',
    storage: [],
    colors: [],
    conditions: [],
  };
  const lookup = {
    intent: 'lookup',
    targets: [{ ...target, storage: [128], colors: ['yellow'], reference: 0 }],
    budget: null,
    priority: 'stock',
  };
  mock.generate
    .mockResolvedValueOnce({
      object: { intent, targets: [], budget: null, priority: null },
    })
    .mockResolvedValueOnce({ object: lookup });
  const result = await planShoppingTurn({
    currency: 'NGN',
    messages: [{ role: 'user', content: 'Is the yellow 128GB in stock?' }],
    prior: { version: 1, targets: [target], budget: null },
    timeoutMs: 3000,
  });
  expect(result).toEqual(lookup);
  expect(mock.generate).toHaveBeenCalledTimes(2);
  expect(mock.generate.mock.calls[1][0].overallTimeoutMs).toBeLessThanOrEqual(
    3000
  );
});
it('shows a conflicting planner the verified amounts without inventing a spending limit', async () => {
  mock.generate.mockClear();
  mock.providers.mockReturnValue([{ name: 'openai:test' }]);
  const target = {
    model: 'iphone 11',
    storage: [128],
    colors: ['yellow'],
    conditions: [],
  };
  mock.generate.mockResolvedValue({
    object: { intent: 'recheck', targets: [], budget: null, priority: 'price' },
  });
  await planShoppingTurn({
    currency: 'NGN',
    messages: [
      {
        role: 'user',
        content: 'I no wan pass 300k. How much be the yellow one?',
      },
    ],
    prior: { version: 1, targets: [target], budget: null },
    timeoutMs: 3000,
  });
  expect(
    JSON.parse(mock.generate.mock.lastCall?.[0].prompt).amountsMentioned
  ).toEqual([300000]);
});

it('gives the planner the active selection independently of comparison order', async () => {
  mock.generate.mockClear();
  mock.providers.mockReturnValue([{ name: 'openai:test' }]);
  mock.generate.mockResolvedValue({
    object: {
      intent: 'recheck',
      selectionIndex: 0,
      targets: [],
      budget: null,
      priority: 'price',
    },
  });
  const prior = {
    version: 1 as const,
    targets: [128, 256].map((storage) => ({
      model: 'iphone 15',
      storage: [storage],
      colors: [],
      conditions: [],
    })),
    budget: null,
    focusedIndex: 1,
    lowerStartingPriceIndex: 0,
  };
  await planShoppingTurn({
    currency: 'NGN',
    messages: [{ role: 'user', content: 'How much is the first one?' }],
    prior,
    timeoutMs: 3000,
  });
  expect(JSON.parse(mock.generate.mock.lastCall?.[0].prompt).previous).toEqual(
    prior
  );
});

it.each([
  [1, 4800],
  [2, 2500],
])('reserves time for other providers only when needed with %i configured', async (count, limit) => {
  mock.providers.mockReturnValue(
    Array.from({ length: count }, (_, i) => ({ name: `provider-${i}` }))
  );
  mock.generate.mockResolvedValue({
    object: { intent: 'clarify', targets: [], budget: null, priority: null },
  });
  await planShoppingTurn({
    currency: 'NGN',
    messages: [
      {
        role: 'user',
        content: 'I have ₦400k. Compare iPhone 12 and iPhone 13.',
      },
    ],
    timeoutMs: 4800,
  });
  expect(mock.generate.mock.lastCall?.[0]).toMatchObject({
    overallTimeoutMs: 4800,
    perProviderTimeoutMs: limit,
  });
});

it('sends the latest question separately with one addressable recommendation and no private IDs', async () => {
  mock.providers.mockReturnValue([{ name: 'openai:test' }]);
  mock.generate.mockResolvedValue({ object: { intent: 'other' } });
  const next = 'Have you got your pick in blue?';
  await planShoppingTurn({
    currency: 'NGN',
    messages: [
      { role: 'user', content: 'Pick a camera phone' },
      { role: 'assistant', content: 'The first one.' },
      { role: 'user', content: next },
    ],
    prior: {
      version: 1,
      targets: ['iphone 12', 'iphone 13'].map((model) => ({
        model,
        storage: [],
        conditions: [],
        colors: [],
      })),
      suggestion: { index: 1, gb: 256, condition: 'used' },
      budget: null,
      productIds: ['hidden', 'hidden'],
    },
    timeoutMs: 3600,
  });
  const request = JSON.parse(mock.generate.mock.lastCall?.[0].prompt);
  expect(request.question).toBe(next);
  expect(request.recommendation).toMatchObject({
    model: 'iphone 13',
    storage: [256],
    conditions: ['used'],
    reference: 1,
  });
  expect(JSON.stringify(request)).not.toContain('hidden');
  expect(JSON.stringify(request.turns)).not.toContain(next);
});

it('does not spend the failover allowance on a lone provider', async () => {
  mock.providers.mockReturnValue([{ name: 'openai:test' }]);
  mock.generate.mockResolvedValue({ object: { intent: 'other' } });
  await planShoppingTurn({
    currency: 'NGN',
    messages: [{ role: 'user', content: 'Show the first one' }],
    timeoutMs: 6000,
  });
  expect(mock.generate.mock.lastCall?.[0]).toMatchObject({
    overallTimeoutMs: 4800,
    perProviderTimeoutMs: 4800,
  });
});

it('uses a structured coaching decision without another model call', async () => {
  mock.generate.mockReset();
  mock.providers.mockReturnValue([{ name: 'openai:test' }]);
  const object = {
    intent: 'clarify',
    targets: [],
    priority: 'battery',
    budget: null,
    missingDecisionInput: 'candidates',
  };
  mock.generate.mockResolvedValue({ object });
  const result = await planShoppingTurn({
    currency: 'NGN',
    messages: [
      { role: 'user', content: 'Two phones for long days off grid. Which?' },
    ],
    timeoutMs: 4000,
  });
  expect(result).toEqual(object);
  expect(mock.generate).toHaveBeenCalledOnce();
});
it('converts a recommendation without named candidates into coaching, never a speculative search', async () => {
  mock.generate.mockReset();
  mock.providers.mockReturnValue([{ name: 'openai:test' }]);
  const object = {
    intent: 'recommend',
    targets: [],
    priority: 'battery',
    budget: null,
    practicalAdvice:
      'Sustained outdoor recording needs good cooling to keep filming in sunlight.',
  };
  mock.generate.mockImplementationOnce(async ({ schema }) => ({
    object: schema.parse(object),
  }));
  const result = await planShoppingTurn({
    currency: 'NGN',
    messages: [{ role: 'user', content: 'Which phone for filming all day?' }],
    timeoutMs: 4000,
  });
  expect(result).toMatchObject({
    ...object,
    intent: 'clarify',
    missingDecisionInput: 'budget',
  });
});

it.each([
  'coming',
  'wishes',
] as const)('retains the seasonal contract during %s when the primary fails', async (santaPhase) => {
  mock.generate.mockReset().mockRejectedValue(new Error('Primary unavailable'));
  mock.providers.mockReturnValue([
    { name: 'openai:test' },
    { name: 'qwen:test' },
    { name: 'google:test' },
  ]);
  await planShoppingTurn({
    messages: [{ role: 'user', content: 'I wish for a blue iPhone 13 128GB' }],
    currency: 'NGN',
    santaPhase,
    timeoutMs: 4500,
  });
  const request = mock.generate.mock.calls[0][0];
  expect(request.chain).toEqual([{ name: 'openai:test' }]);
  expect(request.system).toContain('santaLetter');
});
