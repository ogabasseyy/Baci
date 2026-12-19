import { expect, it, vi } from 'vitest';
import {
  interpreted,
  planShoppingTurn,
  run,
} from './provider-context.test-support';

it('excludes unknown identifiers from public prompts while retaining the shopping goal', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'fake');
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'fake');
  run.mockResolvedValue({
    object: {
      intent: 'clarify',
      targets: [],
      priority: 'battery',
      budget: null,
    },
  });
  await interpreted({
    currency: 'NGN',
    messages: [
      {
        role: 'user',
        content:
          'QA 4922. I am comparing two phones for battery life. UnlistedAlias. I don’t want a used iPhone.',
      },
    ],
    timeoutMs: 4000,
  });
  const opts = run.mock.lastCall?.[0];
  expect(opts.promptForProvider('openai:test')).toContain('UnlistedAlias');
  const question = JSON.parse(opts.promptForProvider('google:test')).question;
  expect(question).toMatchObject({ action: 'recommend', priority: 'battery' });
  for (const provider of ['google:test', 'qwen:test']) {
    const prompt = opts.promptForProvider(provider);
    expect(prompt).not.toMatch(/4922|UnlistedAlias|I don/);
  }
});
it('screens the complete conversation for fragmented contact numbers', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'fake');
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'fake');
  run.mockResolvedValue({
    object: { intent: 'other', targets: [], priority: null, budget: null },
  });
  await planShoppingTurn({
    currency: 'NGN',
    messages: [
      'Which iPhone should I buy? My mobile starts with 08 03',
      'then 12 34',
      'then 56 7',
    ].map((content) => ({ role: 'user' as const, content })),
    timeoutMs: 4000,
  });
  expect(run.mock.lastCall?.[0].promptForProvider).toBeUndefined();
});

it.each([
  '400000 naira',
  '400 thousand naira',
  'NGN400k',
  'NGN400000',
])('projects compact amounts %s and completes a partial coaching decision', async (amount) => {
  vi.stubEnv('OPENAI_API_KEY', 'fake');
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'fake');
  run.mockResolvedValue({
    object: {
      intent: 'clarify',
      targets: [],
      priority: 'battery',
      budget: { currency: 'NGN', amount: 400000, exclusive: true },
    },
  });
  const result = await interpreted({
    currency: 'NGN',
    messages: [
      {
        role: 'user',
        content: `Which phone under ${amount} with at least 256GB, water resistance and 5G?`,
      },
    ],
    timeoutMs: 4000,
  });
  const prompt = JSON.parse(
    run.mock.lastCall?.[0].promptForProvider('google:test')
  );
  expect(prompt.question.hasBudget).toBe(true);
  expect(prompt.verifiedBudget).toBeUndefined();
  expect(JSON.stringify(prompt)).not.toMatch(/400000|256/);
  expect(prompt.question.requiresOptionClarification).toBe(true);
  expect(prompt.turns).toEqual([]);
  expect(result?.missingDecisionInput).toBe('candidates');
});

it('normalizes a budget-only answer to a continuing buying decision', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'fake');
  const budget = { currency: 'NGN', amount: 400000, exclusive: false };
  run.mockResolvedValue({
    object: {
      intent: 'clarify',
      targets: [],
      priority: null,
      budget,
      continuesDecision: true,
    },
  });
  const result = await planShoppingTurn({
    currency: 'NGN',
    messages: [{ role: 'user', content: '₦400k' }],
    prior: {
      version: 1,
      targets: [],
      budget: null,
      coaching: { priority: 'battery', missingDecisionInput: 'budget' },
    },
    timeoutMs: 4000,
  });
  expect(result).toMatchObject({
    missingDecisionInput: 'candidates',
    budget,
    continuesDecision: true,
  });
});

it('keeps a reply to an external identifier question off public chains', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'fake');
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'fake');
  run.mockResolvedValue({
    object: { intent: 'other', priority: null, targets: [], budget: null },
  });
  await planShoppingTurn({
    currency: 'NGN',
    messages: [
      { role: 'user', content: 'Which phone should I buy?' },
      { role: 'assistant', content: 'What is your Discord tag?' },
      { role: 'user', content: 'skits' },
    ],
    timeoutMs: 4000,
  });
  expect(run.mock.lastCall?.[0].promptForProvider).toBeUndefined();
});
it('does not disclose payment replies when the trimmed prompt contains only an amount', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'fake');
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'fake');
  run.mockResolvedValue({
    object: { intent: 'other', priority: null, targets: [], budget: null },
  });
  const answer = { role: 'user' as const, content: '₦400k' };
  await planShoppingTurn({
    currency: 'NGN',
    messages: [answer],
    admissionMessages: [
      { role: 'assistant', content: 'How much have you paid?' },
      answer,
    ],
    prior: {
      version: 1,
      targets: [],
      budget: null,
      coaching: { priority: 'battery', missingDecisionInput: 'budget' },
    },
    timeoutMs: 4000,
  });
  expect(run.mock.lastCall?.[0].promptForProvider).toBeUndefined();
});
it('builds recovery requests only from current input and structured state', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'fake');
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'fake');
  run.mockResolvedValue({
    object: { intent: 'other', priority: null, targets: [], budget: null },
  });
  await interpreted({
    currency: 'NGN',
    messages: [
      { role: 'user', content: 'skits' },
      { role: 'assistant', content: 'Thanks.' },
      { role: 'user', content: 'Which phone should I buy?' },
    ],
    timeoutMs: 4000,
  });
  for (const name of ['google:test', 'qwen:test']) {
    const prompt = run.mock.lastCall?.[0].promptForProvider(name);
    expect(prompt).not.toContain('skits');
    expect(JSON.parse(prompt).turns).toEqual([]);
  }
});
it('cannot disclose a credential because its digits coincide with storage', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'fake');
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'fake');
  run.mockClear().mockResolvedValue({
    object: { intent: 'other', targets: [], priority: null, budget: null },
  });
  await planShoppingTurn({
    currency: 'NGN',
    messages: [
      { role: 'user', content: 'Which phone should I buy? mPIN 1024.' },
    ],
    timeoutMs: 4800,
  });
  const opts = run.mock.lastCall?.[0];
  if (opts?.chain.some((p: { name: string }) => p.name.startsWith('google:')))
    expect(opts.promptForProvider('google:gemini')).not.toContain('1024');
});

it('uses one private decision across the model chain without the original wording', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'fake');
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'fake');
  run.mockClear().mockResolvedValue({
    object: { intent: 'other', targets: [], priority: null, budget: null },
  });
  const { shoppingProvider } = await import('./shopping-provider');
  await shoppingProvider.run(async () => {
    shoppingProvider.setAdvice({
      priority: 'battery',
      action: 'recommend',
      subject: null,
    });
    await planShoppingTurn({
      currency: 'NGN',
      messages: [
        {
          role: 'user',
          content: 'A long shift at Riverside without electricity.',
        },
      ],
      timeoutMs: 4800,
    });
  });
  const opts = run.mock.lastCall?.[0];
  expect(opts.chain.map((p: { name: string }) => p.name)).toContain(
    'google:gemini-3.1-flash-lite'
  );
  for (const name of ['google:test', 'qwen:test']) {
    const prompt = opts.promptForProvider(name);
    expect(prompt).toContain('battery');
    expect(prompt).not.toContain('Riverside');
  }
  expect(shoppingProvider.advice()).toBeUndefined();
});
