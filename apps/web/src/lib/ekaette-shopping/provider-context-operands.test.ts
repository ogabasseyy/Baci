import { expect, it, vi } from 'vitest';
import {
  interpreted,
  planShoppingTurn,
  run,
} from './provider-context.test-support';

it('keeps both verified models in an abbreviated comparison on every provider', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'fake');
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'fake');
  run.mockClear().mockResolvedValue({
    object: { intent: 'other', targets: [], priority: null, budget: null },
  });
  const { shoppingProvider } = await import('./shopping-provider');

  const content = 'Compare iPhone 12 and 13 for battery life.';
  await shoppingProvider.run(async () => {
    shoppingProvider.setAdvice({
      priority: 'battery',
      action: 'recommend',
      subject: null,
    });
    await planShoppingTurn({
      currency: 'NGN',
      messages: [{ role: 'user', content }],
      timeoutMs: 4800,
    });
  });
  const opts = run.mock.lastCall?.[0];
  expect(opts.promptForProvider('openai:test')).toContain(content);
  for (const name of ['qwen:test', 'google:test'])
    expect(JSON.parse(opts.promptForProvider(name)).question.models).toEqual([
      'Candidate 1',
      'Candidate 2',
    ]);
});
it('distinguishes software workloads with the same suggested priority on the primary', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'fake');
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'fake');
  run.mockClear().mockResolvedValue({
    object: { intent: 'other', targets: [], priority: null, budget: null },
  });
  const { shoppingProvider } = await import('./shopping-provider');
  for (const name of ['AutoCAD', 'Photoshop']) {
    await shoppingProvider.run(async () => {
      shoppingProvider.setAdvice({
        priority: 'performance',
        action: 'recommend',
        subject: null,
      });
      await planShoppingTurn({
        currency: 'NGN',
        messages: [{ role: 'user', content: `I need a laptop for ${name}` }],
        timeoutMs: 4800,
      });
    });
    const opts = run.mock.lastCall?.[0];
    expect(opts.promptForProvider('openai:model')).toContain(name);
    expect(opts.promptForProvider('google:model')).not.toContain(name);
  }
});
it('keeps the USD amount local and tells both providers a budget is available', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'fake');
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'fake');
  run.mockClear().mockResolvedValue({
    object: { intent: 'other', targets: [], priority: null, budget: null },
  });
  await interpreted({
    currency: 'USD',
    messages: [
      { role: 'user', content: 'Which phone under USD 500 should I buy?' },
    ],
    timeoutMs: 4800,
  });
  const opts = run.mock.lastCall?.[0];
  for (const provider of ['qwen:test', 'google:test'])
    expect(JSON.parse(opts.promptForProvider(provider))).toMatchObject({
      currency: 'USD',
      question: { hasBudget: true },
    });
});
it('never restores payment amounts or mixed identifiers into recovery', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'fake');
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'fake');
  for (const note of ['I was overcharged USD 500.', "My kik's midnight."]) {
    run.mockClear().mockResolvedValue({
      object: { intent: 'other', targets: [], priority: null, budget: null },
    });
    await planShoppingTurn({
      currency: 'USD',
      messages: [
        { role: 'user', content: `Which phone should I buy? ${note}` },
      ],
      timeoutMs: 4800,
    });
    const opts = run.mock.lastCall?.[0];
    for (const provider of ['qwen:test', 'google:test'])
      if (opts?.promptForProvider)
        expect
          .soft(opts.promptForProvider(provider))
          .not.toMatch(/500|midnight/);
  }
});
it('keeps config values local when recovery reasons about an unfamiliar workload', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'fake');
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'fake');
  run.mockClear().mockResolvedValue({
    object: { intent: 'other', targets: [], priority: null, budget: null },
  });
  await interpreted({
    currency: 'NGN',
    messages: [
      {
        role: 'user',
        content: 'Which new blue phone should I buy for vlogging?',
      },
    ],
    timeoutMs: 4800,
  });
  const opts = run.mock.lastCall?.[0];
  for (const provider of ['qwen:test', 'google:test'])
    expect(
      JSON.stringify(JSON.parse(opts.promptForProvider(provider)).question)
    ).not.toMatch(/blue|new/);
});
it('keeps the approved workload even if an earlier exchange was excluded from recovery', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'fake');
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'fake');
  run.mockClear().mockResolvedValue({
    object: { intent: 'other', targets: [], priority: null, budget: null },
  });
  const { shoppingProvider } = await import('./shopping-provider');
  await shoppingProvider.run(async () => {
    shoppingProvider.setAdvice({
      priority: 'performance',
      action: 'recommend',
      subject: null,
    });
    await planShoppingTurn({
      currency: 'NGN',
      messages: [
        { role: 'user', content: 'Which laptop should I buy? 😊' },
        { role: 'assistant', content: 'What will you use it for most often?' },
        { role: 'user', content: 'I need a laptop for AutoCAD' },
      ],
      timeoutMs: 4800,
    });
  });
  const opts = run.mock.lastCall?.[0];
  expect(opts.promptForProvider?.('openai:test') ?? opts.prompt).toContain(
    'AutoCAD'
  );
});
it('sends only a typed decision to recovery for a mixed turn even if the handle is a catalogue colour', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'fake');
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'fake');
  run.mockClear().mockResolvedValue({
    object: { intent: 'other', targets: [], priority: null, budget: null },
  });
  const { shoppingProvider } = await import('./shopping-provider');
  await shoppingProvider.run(async () => {
    shoppingProvider.setAdvice({
      action: 'recommend',
      subject: null,
      priority: 'camera',
    });
    await planShoppingTurn({
      currency: 'NGN',
      messages: [
        {
          role: 'user',
          content: "Which phone should I buy, my kik's midnight.",
        },
      ],
      timeoutMs: 4800,
    });
  });
  for (const provider of ['qwen:test', 'google:test']) {
    const prompt = run.mock.lastCall?.[0].promptForProvider(provider);
    expect(prompt).not.toMatch(/midnight|kik|Which phone/);
    expect(JSON.parse(prompt).question).toMatchObject({
      action: 'recommend',
      priority: 'camera',
    });
  }
});

it('does not use account identifiers as shopping candidates even when they look like products', async () => {
  const { shoppingBrief } = await import('./shopping-evidence');
  const frame = {
    action: 'recommend',
    subject: null,
    priority: 'camera',
  } as const;
  for (const id of [
    '@iphone13',
    'https://example.com/iphone13',
    'name+iphone13@example.org',
    '@256GB',
  ]) {
    const brief = shoppingBrief(
      `Which phone should I buy? Follow me on X ${id}`,
      'NGN',
      frame
    );
    expect(brief.models).toEqual([]);
    expect(brief.options.storage).toEqual([]);
  }
  expect(
    shoppingBrief("I don't want a used phone", 'NGN', frame).options.conditions
  ).not.toContain('used');
});
it('keeps a canonical model lookup available during a private service outage', async () => {
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'fake');
  vi.stubEnv('OPENAI_API_KEY', '');
  vi.stubEnv('OPENAI_API_KEY_BACKUP', '');
  run.mockClear().mockResolvedValue({
    object: { intent: 'other', targets: [], priority: null, budget: null },
  });
  await planShoppingTurn({
    messages: [{ role: 'user', content: 'How much is the iPhone 13?' }],
    currency: 'NGN',
    timeoutMs: 4000,
  });
  const request = run.mock.lastCall?.[0];
  expect(
    JSON.parse(request.promptForProvider('google:test')).question.models
  ).toEqual(['Candidate 1']);
  expect(request.prompt).not.toContain('How much');
});
it('keeps an interpreted buying decision in coaching when recovery proposes a broad listing', async () => {
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'test');
  run.mockResolvedValueOnce({
    providerName: 'google:test',
    object: {
      intent: 'discover',
      priority: null,
      budget: null,
      targets: [],
    },
  });
  const result = await interpreted({
    currency: 'NGN',
    messages: [
      {
        role: 'user',
        content: 'Which phone can keep going without carrying a power bank?',
      },
    ],
    timeoutMs: 5000,
  });
  expect(result).toMatchObject({
    intent: 'clarify',
    priority: 'battery',
    missingDecisionInput: 'budget',
  });
});
