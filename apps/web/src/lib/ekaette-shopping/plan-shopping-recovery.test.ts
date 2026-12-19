import { expect, it } from 'vitest';
import { mock, planShoppingTurn } from './plan-shopping-turn.test-support';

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
