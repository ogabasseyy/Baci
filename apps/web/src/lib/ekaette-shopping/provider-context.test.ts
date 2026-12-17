import { afterEach, expect, it, vi } from 'vitest';
import { planShoppingTurn } from './plan-shopping-turn';

const run = vi.hoisted(() => vi.fn());
vi.mock('@/ai/generate-object-with-chain', () => ({
  generateObjectWithChain: run,
}));
afterEach(() => vi.unstubAllEnvs());
it('keeps assistant context only in the primary prompt during public recovery', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'fake');
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'fake');
  run.mockResolvedValue({
    object: { intent: 'other', priority: null, targets: [], budget: null },
  });
  await planShoppingTurn({
    currency: 'NGN',
    messages: [
      { role: 'user', content: 'Show me the iPhone 13' },
      {
        role: 'assistant',
        content: 'I suggested the iPhone 13 for its battery life.',
      },
      { role: 'user', content: 'Why that one?' },
    ],
    timeoutMs: 4800,
  });
  const options = run.mock.calls[0][0];
  expect(options.chain.map((p: { name: string }) => p.name)).toContain(
    'google:gemini-2.5-flash'
  );
  expect(
    options.promptForProvider?.('openai:gpt-6-sol') ?? options.prompt
  ).toContain('battery life');
  for (const name of ['qwen:model', 'google:gemini-2.5-flash'])
    expect(options.promptForProvider?.(name) ?? options.prompt).not.toContain(
      'battery life'
    );
});
it('never serializes financing choices for a later public question', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'fake');
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'fake');
  run.mockResolvedValue({
    object: { intent: 'other', priority: null, targets: [], budget: null },
  });
  await planShoppingTurn({
    currency: 'NGN',
    messages: [{ role: 'user', content: 'Show me an iPhone 13' }],
    prior: {
      version: 1,
      targets: [],
      budget: null,
      journey: { situation: 'save_first', creditDeclined: true },
    },
    timeoutMs: 4800,
  });
  const options = run.mock.lastCall?.[0];
  expect(options.promptForProvider('openai:model')).toContain('creditDeclined');
  expect(options.promptForProvider('qwen:model')).not.toContain(
    'creditDeclined'
  );
  expect(options.promptForProvider('google:model')).not.toContain('save_first');
});
it('cannot approve an unchanged selection with only the first part of a question', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'fake');
  const phone = {
    model: 'iphone 13',
    colors: [],
    storage: [128],
    conditions: [],
  };
  run.mockResolvedValue({
    object: {
      intent: 'lookup',
      priority: 'stock',
      budget: null,
      unchangedSelection: true,
      targets: [{ ...phone, storage: [], anchor: 'saved', reference: 0 }],
    },
  });
  const result = await planShoppingTurn({
    currency: 'NGN',
    messages: [
      {
        role: 'user',
        content:
          'Is it in stock? ' +
          'My current one is fine. '.repeat(40) +
          'But it must be 512GB.',
      },
    ],
    prior: { version: 1, targets: [phone], budget: null },
    timeoutMs: 4800,
  });
  expect(result?.intent).toBe('clarify');
});
it('supplies a Google-compatible structured output contract only on recovery', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'fake');
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'fake');
  run.mockResolvedValue({
    object: { intent: 'other', priority: null, targets: [], budget: null },
  });
  await planShoppingTurn({
    currency: 'NGN',
    messages: [{ role: 'user', content: 'Show me an iPhone 13' }],
    timeoutMs: 4800,
  });
  const schema = run.mock.lastCall?.[0].schemaForProvider;
  expect(schema('openai:model')).toBeUndefined();
  expect(schema('qwen:model')).toBeUndefined();
  const wire = schema('google:gemini-2.5-flash-lite').jsonSchema;
  expect(wire.properties.targets.items.required).toContain('anchor');
  expect(JSON.stringify(wire.properties.modelPreference)).not.toContain(
    'const'
  );
});
