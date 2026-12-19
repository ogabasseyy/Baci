import { expect, it, vi } from 'vitest';
import {
  interpreted,
  planShoppingTurn,
  providers,
  run,
} from './provider-context.test-support';

it.each([
  {
    intent: 'payment_help',
    journey: { situation: 'save_first', creditUpdate: 'decline' },
  },
  { intent: 'orders' },
  { intent: 'lookup', paymentQuestion: 'wallet_activity' },
  {
    intent: 'clarify',
    journey: { situation: 'need_now', creditUpdate: 'accept' },
  },
])('rejects service decisions and journey edits from recovery providers %o', async (proposal) => {
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'fake');
  const object = { ...proposal, priority: null, budget: null, targets: [] };
  run.mockResolvedValueOnce({ providerName: 'google:test', object });
  expect(
    await interpreted({
      currency: 'NGN',
      messages: [{ role: 'user', content: 'Which phone should I buy?' }],
      timeoutMs: 4800,
    })
  ).toBeNull();
  const options = run.mock.lastCall?.[0];
  for (const provider of ['qwen:test', 'google:test']) {
    expect(options.systemForProvider(provider)).not.toContain('payment_help');
    expect(options.validate(object, object, provider)).toBeTruthy();
  }

  expect(options.validate(object, object, 'openai:test')).toBeNull();
});
it('keeps both legacy and saved spending limits on Baci', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'test');
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'test');
  run.mockResolvedValueOnce({
    object: { intent: 'compare', budget: null, priority: null, targets: [] },
  });
  await interpreted({
    currency: 'NGN',
    messages: [{ role: 'user', content: 'Compare iPhone 12 and iPhone 13' }],
    prior: {
      version: 1,
      budget: { amount: 937215, currency: 'USD', exclusive: false },
      targets: [
        {
          model: 'iphone 13',
          conditions: [],
          storage: [],
          colors: [],
          budget: { amount: 815423, currency: 'NGN', exclusive: true },
        },
      ],
    },
    timeoutMs: 4800,
  });
  const prompt = run.mock.lastCall?.[0].promptForProvider;
  for (const name of ['google:model', 'qwen:model'])
    expect(prompt(name)).not.toMatch(/937215|815423|USD/);
  expect(prompt('openai:model')).toContain('815423');
});
it('cannot invent a budget or candidate when a shopper just explains their needs', async () => {
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'test');
  run.mockResolvedValueOnce({
    providerName: 'google:test',
    object: {
      intent: 'clarify',
      priority: 'battery',
      missingDecisionInput: 'use',
      targets: [
        {
          model: 'Generic Smartphone A',
          anchor: 'named',
          storage: [],
          conditions: [],
          colors: [],
        },
      ],
      budget: { currency: 'NGN', amount: 1000000, exclusive: false },
    },
  });
  const result = await interpreted({
    currency: 'NGN',
    messages: [
      {
        role: 'user',
        content:
          'I work in remote areas with no electricity. What would you choose?',
      },
    ],
    timeoutMs: 4800,
  });
  expect(result).toMatchObject({
    intent: 'clarify',
    priority: 'battery',
    missingDecisionInput: 'budget',
    targets: [],
    budget: null,
  });
});
it('uses the saved recommendation when recovery answers a price question with a fresh recommendation', async () => {
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'test');
  run.mockResolvedValueOnce({
    providerName: 'google:test',
    object: {
      intent: 'recommend',
      targets: [
        {
          model: 'iphone 12',
          anchor: 'saved',
          reference: 0,
          colors: [],
          storage: [],
        },
      ],
      budget: null,
      priority: 'price',
    },
  });
  const result = await providers.run(() => {
    providers.setAdvice({
      action: 'price',
      priority: null,
      subject: 'recommendation',
    });
    return planShoppingTurn({
      currency: 'NGN',
      messages: [{ role: 'user', content: 'How much is your pick?' }],
      prior: {
        version: 1,
        budget: null,
        targets: ['iphone 12', 'iphone 13'].map((model) => ({
          model,
          colors: [],
          storage: [],
          conditions: [],
        })),
        suggestion: { index: 1, gb: 128 },
      },
      timeoutMs: 4800,
    });
  });
  expect(result?.intent).toBe('lookup');
  expect(result?.targets).toMatchObject([
    { model: 'iphone 13', anchor: 'recommendation', reference: 1 },
  ]);
});
it('never gives recovery models option tokens, even inside a model reference', async () => {
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'test');
  run.mockResolvedValueOnce({
    object: { intent: 'other', targets: [], priority: null, budget: null },
  });
  await interpreted({
    currency: 'NGN',
    messages: [
      {
        role: 'user',
        content:
          'iPhone 13 midnight is my Kik username. Which phone should I buy?',
      },
    ],
    timeoutMs: 4800,
  });
  for (const name of ['qwen:model', 'google:model'])
    expect(run.mock.lastCall?.[0].promptForProvider(name)).not.toMatch(
      /midnight|username|Kik/
    );
});
it('never lets recovery remove shopper requirements or turn uncertainty into acceptance', async () => {
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'test');
  run.mockResolvedValueOnce({
    providerName: 'google:test',
    object: {
      intent: 'clarify',
      priority: 'battery',
      targets: [],
      budget: null,
      continuesDecision: true,
      clearRequirements: ['colors'],
      unverifiedRequirements: false,
      missingDecisionInput: 'candidates',
    },
  });
  const result = await interpreted({
    currency: 'NGN',
    messages: [{ role: 'user', content: 'Which would you recommend?' }],
    prior: {
      version: 1,
      budget: null,
      targets: [],
      coaching: {
        priority: 'battery',
        requirements: { colors: ['blue'], storage: [256] },
        unverifiedRequirements: true,
      },
    },
    timeoutMs: 4800,
  });
  expect(result?.clearRequirements).toBeUndefined();
  expect(result?.unverifiedRequirements).not.toBe(false);
});
it('preserves both named operands and the comparison operation independently of the model', async () => {
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'test');
  run.mockResolvedValueOnce({
    providerName: 'google:test',
    object: {
      intent: 'lookup',
      priority: 'price',
      budget: null,
      targets: [
        {
          anchor: 'named',
          model: 'iphone 12',
          storage: [],
          colors: [],
          clear: ['conditions'],
          unverifiedRequirements: false,
        },
      ],
    },
  });
  const result = await providers.run(() => {
    providers.setAdvice({
      action: 'compare',
      priority: 'camera',
      subject: null,
    });
    return planShoppingTurn({
      currency: 'NGN',
      messages: [{ role: 'user', content: 'Compare iPhone 12 and iPhone 13' }],
      timeoutMs: 4800,
    });
  });
  expect(result?.intent).toBe('compare');
  expect(result?.targets.map((t) => t.model)).toEqual([
    'iphone 12',
    'iphone 13',
  ]);
  expect(result?.targets[0].clear).toBeUndefined();
  expect(result?.targets[0].unverifiedRequirements).not.toBe(false);
});
it('resets saved phones when the shopper starts a laptop purchase', async () => {
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'test');
  run.mockResolvedValueOnce({
    providerName: 'google:test',
    object: {
      intent: 'recommend',
      targets: [],
      priority: 'performance',
      budget: null,
      continuesDecision: false,
    },
  });
  const answer = await providers.run(() => {
    providers.setAdvice({
      action: 'recommend',
      priority: 'performance',
      subject: null,
    });
    return planShoppingTurn({
      currency: 'NGN',
      timeoutMs: 4800,
      messages: [{ role: 'user', content: 'Recommend a laptop for AutoCAD' }],
      prior: {
        version: 1,
        budget: null,
        targets: ['iphone 12', 'iphone 13'].map((model) => ({
          model,
          storage: [],
          colors: [],
          conditions: [],
        })),
        coaching: { priority: 'battery', missingDecisionInput: 'budget' },
      },
    });
  });
  expect(answer?.targets).toEqual([]);
  expect(answer?.continuesDecision).not.toBe(true);
});
