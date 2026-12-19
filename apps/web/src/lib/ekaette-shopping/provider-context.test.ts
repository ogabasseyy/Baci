import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { planShoppingTurn } from './plan-shopping-turn';
import { shoppingProvider as providers } from './shopping-provider';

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
  await interpreted({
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
    'google:gemini-3.1-flash-lite'
  );
  expect(
    options.promptForProvider?.('openai:gpt-6-sol') ?? options.prompt
  ).toContain('battery life');
  for (const name of ['qwen:model', 'google:gemini-3.1-flash-lite'])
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
  await interpreted({
    currency: 'NGN',
    messages: [{ role: 'user', content: 'Show me an iPhone 13' }],
    prior: {
      version: 1,
      targets: [],
      budget: null,
      journey: { situation: 'save_first', creditDeclined: true },
      coaching: {
        priority: 'camera',
        researchFocus: 'video',
        missingDecisionInput: 'candidates',
      },
    },
    timeoutMs: 4800,
  });
  const options = run.mock.lastCall?.[0];
  expect(options.promptForProvider('openai:model')).toContain('creditDeclined');
  expect(options.promptForProvider('qwen:model')).not.toContain(
    'creditDeclined'
  );
  expect(options.promptForProvider('google:model')).not.toContain('save_first');
  expect(
    JSON.parse(options.promptForProvider('google:model')).previous.coaching
      .researchFocus
  ).toBe('video');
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
  await interpreted({
    currency: 'NGN',
    messages: [{ role: 'user', content: 'Show me an iPhone 13' }],
    timeoutMs: 4800,
  });
  const schema = run.mock.lastCall?.[0].schemaForProvider;
  expect(schema('openai:model')).toBeUndefined();
  expect(schema('qwen:model')).toBeUndefined();
  const wire = schema('google:gemini-3.5-flash-lite').jsonSchema;
  expect(wire.properties.targets.items.required).toContain('anchor');
  expect(JSON.stringify(wire.properties.modelPreference)).not.toContain(
    'const'
  );
});
it('gives public recovery an addressable assistant pick without assistant prose or listing IDs', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'fake');
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'fake');
  run.mockResolvedValue({
    object: { intent: 'other', targets: [], priority: null, budget: null },
  });
  await interpreted({
    currency: 'NGN',
    messages: [
      {
        role: 'user',
        content: 'Which used iPhone 12 or iPhone 13 should I buy?',
      },
      { role: 'assistant', content: 'Internal note' },
      { role: 'user', content: 'Do you have your pick in blue?' },
    ],
    prior: {
      version: 1,
      budget: null,
      productIds: ['private-a', 'private-b'],
      targets: ['iphone 12', 'iphone 13'].map((model) => ({
        model,
        storage: [],
        conditions: [],
        colors: [],
      })),
      suggestion: { index: 1, gb: 128, condition: 'used' },
    },
    timeoutMs: 4000,
  });
  const options = run.mock.lastCall?.[0];
  for (const name of ['qwen:model', 'google:model']) {
    const prompt = options.promptForProvider(name);
    expect(prompt).not.toMatch(/private-|Internal note/);
    expect(JSON.parse(prompt)).toHaveProperty('referenceRule');
    expect(JSON.parse(prompt)).not.toHaveProperty('targetRule');
    expect(JSON.parse(prompt).recommendation).toEqual({
      model: 'Candidate 2',
      role: 'assistant',
      anchor: 'recommendation',
      reference: 1,
      reuse: ['storage', 'conditions'],
    });
  }
});

it('supplies the initial candidate contract before there is a recommendation to reference', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'fake');
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'fake');
  run.mockResolvedValue({
    object: { intent: 'other', targets: [], priority: null, budget: null },
  });
  await interpreted({
    currency: 'NGN',
    messages: [
      {
        role: 'user',
        content: 'Which used iPhone 12 or iPhone 13 should I buy?',
      },
    ],
    timeoutMs: 4000,
  });
  const input = JSON.parse(
    run.mock.lastCall?.[0].promptForProvider('qwen:model')
  );
  expect(input).toHaveProperty('targetRule');
  expect(input).not.toHaveProperty('referenceRule');
  expect(input).not.toHaveProperty('recommendation');
});

it.each([
  'Which phone should I buy? send money to blue-camera on venmo.',
  'Which phone should I buy? My GitHub - blue-camera.',
  'Which phone should I buy? Viber me at blue-camera.',
  'Which phone should I buy? I still owe you three hundred thousand naira.',
  'Which phone should I buy? my backup codes include 1024 and 512.',
  'Which phone should I buy? Invite blue-camera on zoom.',
  'Which phone should I buy? zoom handle blue-camera.',
  'Which phone should I buy? Use my zoom handle blue-camera.',
  'Which phone should I buy? I live on 12 the green.',
  'Which phone should I buy? my PO box 128',
  'Which phone should I buy? My phone is 08 03',
  'Which iPhone should I buy? My mobile starts with 08 03',
  "Which phone should I buy? I'm on X under midnight.",
  'Which phone should I buy? Follow midnight on X.',
  'Which phone should I buy? I just wired ₦300,000 to you.',
  'Which phone should I buy? I just wired 400k to you.',
  'Which phone should I buy? my mobile 080,123,456,78',
  "Which phone should I buy? I'm on X as ngnshopper42.",
  'Which phone should I buy? dm camera.pro on insta.',
  'Which phone should I buy? camera.pro',
  'Which phone should I buy? use 4821 to access my paypal.',
  'My CVC is 123.',
  'My 2FA is 4821.',
  'Mail me at jane dot doe at example dot com.',
  'drop it off at 12 palm way, ikeja.',
  'Ring me on zero eight zero three double one double two double three four.',
  'Please check out the iPhone 13 in my basket with coupon SAVE20.',
  'My phone is zero eight zero one two three four five six seven eight.',
  '080 1234 512GB',
  'I was debited ₦50000 twice for this phone.',
  'I transferred 500k for the phone yesterday.',
  'Visa ending in 4242 expires 09-28.',
  'Amex ending 1212.',
  'valid thru 09-28',
  'My IG is shopper123.',
  'My identifier is secretvalue.',
  'My private tag is jbtest.',
])('does not create a public recovery prompt for identity disclosures: %s', async (sensitive) => {
  vi.stubEnv('OPENAI_API_KEY', 'fake');
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'fake');
  vi.stubEnv('EKAETTE_PUBLIC_QWEN_RECOVERY', 'true');
  vi.stubEnv('VERCEL_OIDC_TOKEN', 'fake');
  run.mockResolvedValue({
    object: { intent: 'other', targets: [], priority: null, budget: null },
  });
  const user = (content: string) => ({ role: 'user' as const, content });
  for (const messages of [
    [user(`Which phone should I buy? ${sensitive}`)],
    [user(sensitive), user('Which phone should I buy?')],
  ]) {
    await planShoppingTurn({ currency: 'NGN', messages, timeoutMs: 4000 });
    const opts = run.mock.lastCall?.[0];
    if (messages.length > 1 && opts.promptForProvider) {
      // The history boundary can remove an earlier private turn entirely.
      for (const provider of opts.chain) {
        expect(opts.promptForProvider(provider.name)).not.toContain(sensitive);
      }
      continue;
    }
    expect(opts.chain.map((p: { name: string }) => p.name)).toEqual([
      'openai:gpt-6-sol',
    ]);
    expect(opts.promptForProvider).toBeUndefined();
  }
});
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

function interpreted(input: Parameters<typeof planShoppingTurn>[0]) {
  return providers.run(() => {
    providers.setAdvice({
      action: 'recommend',
      priority: 'battery',
      subject: null,
    });
    return planShoppingTurn(input);
  });
}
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
it('gives an authorized primary provider consistent instructions and primary input on a mixed chain', async () => {
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'test');
  vi.stubEnv('META_MODEL_API_KEY', 'test');
  run.mockResolvedValueOnce({
    object: { intent: 'other', targets: [], priority: null, budget: null },
  });
  await interpreted({
    currency: 'NGN',
    messages: [
      { role: 'user', content: 'My long trips need a phone that lasts' },
    ],
    timeoutMs: 4800,
  });
  const req = run.mock.lastCall?.[0];
  expect(req.promptForProvider('meta:test')).toBe(
    req.promptForProvider('openai:test')
  );
  expect(req.systemForProvider('meta:test')).toBe(
    req.systemForProvider('openai:test')
  );
});
it('keeps the actual model name out of recovery planning even for a leading handle', async () => {
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'test');
  run.mockResolvedValueOnce({
    object: { intent: 'other', targets: [], priority: null, budget: null },
  });
  await interpreted({
    currency: 'NGN',
    messages: [
      {
        role: 'user',
        content: 'iphone13 is my Instagram username. Which phone should I buy?',
      },
    ],
    timeoutMs: 4800,
  });
  expect(run.mock.lastCall?.[0].promptForProvider('google:test')).not.toMatch(
    /iphone|instagram/i
  );
});
it('retains laptop coaching independently of phone selections across turns', async () => {
  const { decisionEvidence } = await import('./shopping-evidence');
  const { advanceCoaching } = await import('./advance-coaching');
  const { bindRecoveryDecision } = await import('./bind-recovery-decision');
  const { shoppingBrief } = await import('./shopping-evidence');
  const budget = { amount: 600000, currency: 'NGN', exclusive: true };
  const plan = {
    intent: 'clarify',
    priority: 'performance',
    budget,
    targets: [],
  } as const;
  const first = advanceCoaching(
    { ...plan, targets: [] },
    'candidates',
    undefined,
    decisionEvidence('Show me laptops under ₦600k', 'NGN')
  );
  expect(first.state.coaching).toMatchObject({
    category: 'laptops',
    priority: 'performance',
  });
  const next = bindRecoveryDecision(
    { ...plan, budget: null, targets: [], continuesDecision: true },
    shoppingBrief(
      'Which laptop would you recommend?',
      'NGN',
      { action: 'recommend', priority: 'performance', subject: null },
      first.state
    ),
    first.state
  );
  expect(next.continuesDecision).toBe(true);
  expect(next.missingDecisionInput).not.toBe('budget');
});
describe('recovery execution from the current shopping frame', () => {
  beforeEach(() => {
    vi.stubEnv('GOOGLE_GENAI_API_KEY', 'test');
    run.mockResolvedValue({
      providerName: 'google:test',
      object: { intent: 'discover', targets: [], budget: null, priority: null },
    });
  });
  it.each([
    'How much is the iPhone 13 under USD 500?',
    'iPhone 13 under ₦400k or under ₦500k',
  ])('never loosens an unresolved ceiling on %s', async (content) => {
    const result = await providers.run(() => {
      providers.setAdvice({ action: 'price', priority: null, subject: null });
      return planShoppingTurn({
        currency: 'NGN',
        timeoutMs: 4500,
        messages: [{ role: 'user', content }],
      });
    });
    expect(result).toMatchObject({
      intent: 'clarify',
      targets: [],
      missingDecisionInput: 'budget',
    });
  });
  it.each([
    'phones',
    'tablets',
    'laptops',
  ])('browses %s when availability is requested', async (category) => {
    const result = await providers.run(() => {
      providers.setAdvice({ action: 'stock', priority: null, subject: null });
      return planShoppingTurn({
        currency: 'NGN',
        timeoutMs: 4500,
        messages: [
          { role: 'user', content: `What ${category} do you have in stock?` },
        ],
      });
    });
    expect(result?.intent).toEqual('discover');
  });
  it('binds a finish to the saved second target even if the planner says it is unchanged', async () => {
    const prior = {
      version: 1 as const,
      targets: ['iphone 12', 'iphone 13'].map((model) => ({
        model,
        colors: ['red'],
        conditions: [],
        storage: [128],
      })),
      budget: null,
    };
    run.mockResolvedValueOnce({
      providerName: 'google:test',
      object: {
        intent: 'lookup',
        priority: 'price',
        targets: [
          {
            anchor: 'saved',
            reference: 1,
            model: 'Candidate 2',
            storage: [],
            conditions: [],
            colors: [],
          },
        ],
        unchangedSelection: true,
        budget: null,
      },
    });
    const result = await providers.run(() => {
      providers.setAdvice({
        action: 'price',
        priority: null,
        subject: 'second',
      });
      return planShoppingTurn({
        currency: 'NGN',
        timeoutMs: 4500,
        messages: [
          { role: 'user', content: 'How much is the second one in blue?' },
        ],
        prior,
      });
    });
    expect(result).toMatchObject({
      intent: 'lookup',
      targets: [{ reference: 1, colors: ['blue'], model: 'iphone 13' }],
    });
  });
  it('carries the buying decision to the candidate answer on worker abstention', async () => {
    const prior = {
      version: 1 as const,
      targets: [],
      coaching: {
        objective: 'recommend' as const,
        priority: 'battery' as const,
        missingDecisionInput: 'candidates' as const,
      },
      budget: { currency: 'NGN', amount: 500000, exclusive: false },
    };
    run.mockResolvedValueOnce({
      providerName: 'google:test',
      object: {
        intent: 'recommend',
        continuesDecision: true,
        targets: [],
        budget: null,
        priority: null,
      },
    });
    const result = await providers.run(() =>
      planShoppingTurn({
        currency: 'NGN',
        timeoutMs: 4500,
        messages: [{ role: 'user', content: 'iPhone 12 or iPhone 13?' }],
        prior,
      })
    );
    expect(result).toMatchObject({
      intent: 'recommend',
      continuesDecision: true,
    });
  });
});
it('keeps a configuration verification issue separate from a buying interview', async () => {
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'test');
  run.mockResolvedValueOnce({
    providerName: 'google:test',
    object: { intent: 'other', priority: null, targets: [], budget: null },
  });
  const answer = await providers.run(() => {
    providers.setAdvice({ action: 'price', priority: null, subject: null });
    return planShoppingTurn({
      messages: [
        { role: 'user', content: 'How much is the Galaxy S24 Ultra 16GB RAM?' },
      ],
      currency: 'NGN',
      timeoutMs: 4800,
    });
  });
  expect(answer).toMatchObject({
    intent: 'clarify',
    unverifiedRequirements: true,
  });
  expect(answer?.missingDecisionInput).toBeUndefined();
});
it.each([
  [false, null, []],
  [true, 400000, [256]],
  [undefined, 400000, [256]],
] as const)('applies a shortlist only for the same decision, continuation %s', async (continuesDecision, expectedLimit, storage) => {
  const { shoppingBrief } = await import('./shopping-evidence');
  const { bindRecoveryDecision } = await import('./bind-recovery-decision');
  const { resolveShoppingAction } = await import('./resolve-shopping-action');
  const { asShoppingOperation } = await import('./as-shopping-operation');
  const prior = {
    version: 1 as const,
    targets: [],
    budget: { currency: 'NGN', amount: 400000, exclusive: false },
    coaching: {
      objective: 'recommend' as const,
      priority: 'battery' as const,
      requirements: { storage: [256] },
      missingDecisionInput: 'candidates' as const,
    },
  };
  const text = 'iPhone 12 or iPhone 13?';
  const decision = bindRecoveryDecision(
    {
      intent: 'other',
      targets: [],
      priority: null,
      budget: null,
      continuesDecision,
    },
    shoppingBrief(text, 'NGN', undefined, prior),
    prior
  );
  const resolved = resolveShoppingAction(
    asShoppingOperation(decision, prior),
    text,
    'NGN',
    prior
  );
  expect(resolved?.plan.budget).toEqual(expectedLimit ? prior.budget : null);
  expect(resolved?.plan.priority).toBe(
    continuesDecision === false ? null : 'battery'
  );
  expect(resolved?.plan.intent).toBe(
    continuesDecision === false ? 'compare' : 'recommend'
  );
  expect(resolved?.query.map((t) => t.storage)).toEqual([storage, storage]);
});
it('cannot substitute generic planner advice for feature evidence', async () => {
  const { shoppingBrief } = await import('./shopping-evidence');
  const { bindRecoveryDecision } = await import('./bind-recovery-decision');
  const result = bindRecoveryDecision(
    {
      intent: 'recommend',
      targets: ['Candidate 1', 'Candidate 2'].map((model) => ({
        model,
        anchor: 'named' as const,
        colors: [],
        storage: [],
        conditions: [],
      })),
      priority: 'camera',
      budget: null,
      practicalAdvice: 'Try recording with both in low light.',
    },
    shoppingBrief('iPhone 12 or iPhone 13?', 'NGN', {
      action: 'recommend',
      subject: null,
      priority: 'camera',
    })
  );
  expect(result.intent).toBe('recommend');
  expect(result.practicalAdvice).toBeUndefined();
});

it('withdraws only a locally cleared requirement on a saved phone during recovery', async () => {
  const { shoppingBrief } = await import('./shopping-evidence');
  const { bindRecoveryDecision } = await import('./bind-recovery-decision');
  const { resolveShoppingAction } = await import('./resolve-shopping-action');
  const { asShoppingOperation } = await import('./as-shopping-operation');
  const prior = {
    version: 1 as const,
    budget: null,
    targets: ['iphone 12', 'iphone 13'].map((model) => ({
      model,
      storage: [128],
      colors: [],
      conditions: ['used' as const],
    })),
  };
  const text = 'How much is the second one in blue, any storage?';
  const decision = bindRecoveryDecision(
    { intent: 'lookup', targets: [], priority: null, budget: null },
    shoppingBrief(
      text,
      'NGN',
      { action: 'price', subject: 'second', priority: null },
      prior
    ),
    prior
  );
  const resolved = resolveShoppingAction(
    asShoppingOperation(decision, prior),
    text,
    'NGN',
    prior
  );
  expect(resolved?.query).toMatchObject([
    { model: 'iphone 13', colors: ['blue'], storage: [], conditions: ['used'] },
  ]);
});

it('binds explicit removal of a budget without requiring a replacement', async () => {
  const { shoppingBrief } = await import('./shopping-evidence');
  const { bindRecoveryDecision } = await import('./bind-recovery-decision');
  const { resolveShoppingAction } = await import('./resolve-shopping-action');
  const { asShoppingOperation } = await import('./as-shopping-operation');
  const prior = {
    version: 1 as const,
    targets: ['iphone 12', 'iphone 13'].map((model) => ({
      model,
      storage: [],
      conditions: [],
      colors: [],
    })),
    budget: { amount: 400000, currency: 'NGN', exclusive: false },
  };
  const text = 'How much is the second one? Ignore my budget.';
  const action = bindRecoveryDecision(
    { intent: 'other', targets: [], budget: null, priority: null },
    shoppingBrief(
      text,
      'NGN',
      { action: 'price', priority: null, subject: 'second' },
      prior
    ),
    prior
  );
  expect(action).toMatchObject({ intent: 'lookup', clearBudget: true });
  const resolved = resolveShoppingAction(
    asShoppingOperation(action, prior),
    text,
    'NGN',
    prior
  );
  expect(resolved?.query[0].model).toBe('iphone 13');
  expect(resolved?.plan.budget).toBeNull();
});
it('carries an option withdrawal while waiting for the shortlist', async () => {
  const { shoppingBrief } = await import('./shopping-evidence');
  const { bindRecoveryDecision } = await import('./bind-recovery-decision');
  const prior = {
    version: 1 as const,
    targets: [],
    budget: null,
    coaching: {
      priority: 'camera' as const,
      requirements: { storage: [256] },
      missingDecisionInput: 'candidates' as const,
    },
  };
  const action = bindRecoveryDecision(
    {
      intent: 'clarify',
      continuesDecision: true,
      targets: [],
      budget: null,
      priority: null,
    },
    shoppingBrief('Any storage is fine.', 'NGN', undefined, prior),
    prior
  );
  expect(action.clearRequirements).toEqual(['storage']);
});
it.each([
  'pre-owned',
  'second-hand',
  'open box',
])('accepts normalized evidence to resolve pending %s requirements', async (condition) => {
  const { resolveShoppingAction } = await import('./resolve-shopping-action');
  const prior = {
    version: 1 as const,
    targets: [],
    budget: null,
    coaching: {
      priority: 'camera' as const,
      pendingAxes: ['conditions' as const],
    },
  };
  const text = `Show me a ${condition} iPhone 13`;
  const resolved = resolveShoppingAction(
    {
      intent: 'lookup',
      priority: 'price',
      continuesDecision: true,
      budget: null,
      targets: [
        {
          model: 'iphone 13',
          anchor: 'named',
          storage: [],
          colors: [],
          conditions: [condition === 'open box' ? 'open_box' : 'used'],
        },
      ],
    },
    text,
    'NGN',
    prior
  );
  expect(resolved?.query[0].model).toBe('iphone 13');
  expect(resolved?.query[0].unverifiedRequirements).toBeUndefined();
});

it.each([
  ['iPhone 14 vs the first one?', 'first', ['iphone 14', 'iphone 12']],
  [
    'Compare iPhone 14 with the first one.',
    'first',
    ['iphone 14', 'iphone 12'],
  ],
  ['The second one vs Apple iPhone 14?', 'second', ['iphone 13', 'iphone 14']],
  ['iPhone 14 256GB vs the first one?', 'first', ['iphone 14', 'iphone 12']],
] as const)('compares a named candidate with the saved operand in %s', async (text, subject, expected) => {
  const { shoppingBrief } = await import('./shopping-evidence');
  const { bindRecoveryDecision } = await import('./bind-recovery-decision');
  const { resolveShoppingAction } = await import('./resolve-shopping-action');
  const { asShoppingOperation } = await import('./as-shopping-operation');
  const prior = {
    version: 1 as const,
    targets: ['iphone 12', 'iphone 13'].map((model) => ({
      model,
      storage: [128],
      conditions: [],
      colors: [],
    })),
    budget: null,
  };
  const action = bindRecoveryDecision(
    { intent: 'compare', targets: [], priority: null, budget: null },
    shoppingBrief(
      text,
      'NGN',
      { action: 'compare', priority: null, subject },
      prior
    ),
    prior
  );
  const resolved = resolveShoppingAction(
    asShoppingOperation(action, prior),
    text,
    'NGN',
    prior
  );
  expect(resolved?.query.map((item) => item.model)).toEqual(expected);
  expect(
    resolved?.query.find((item) => item.model !== 'iphone 14')?.storage
  ).toEqual([128]);
  if (text.includes('256GB')) expect(resolved?.query[0].storage).toEqual([256]);
});

it.each([
  [
    'Compare iPhone 14 under ₦400k with the first one under ₦350k',
    400000,
    350000,
  ],
  ['iPhone 12 under ₦400k vs iPhone 14', 400000, undefined],
  ['Compare iPhone 12 under ₦400k with iPhone 14 under ₦550k', 400000, 550000],
  ['iPhone 14 under ₦400k vs the first one', 400000, undefined],
] as const)('keeps each price limit on its own operand: %s', async (text, left, right) => {
  const { shoppingBrief } = await import('./shopping-evidence');
  const { bindRecoveryDecision } = await import('./bind-recovery-decision');
  const { resolveShoppingAction } = await import('./resolve-shopping-action');
  const { asShoppingOperation } = await import('./as-shopping-operation');
  const prior = {
    version: 1 as const,
    targets: ['iphone 12', 'iphone 13'].map((model) => ({
      model,
      storage: [],
      conditions: [],
      colors: [],
    })),
    budget: null,
  };
  const action = bindRecoveryDecision(
    { intent: 'compare', targets: [], priority: null, budget: null },
    shoppingBrief(
      text,
      'NGN',
      {
        action: 'compare',
        priority: null,
        subject: text.includes('first') ? 'first' : null,
      },
      prior
    ),
    prior
  );
  const resolved = resolveShoppingAction(
    asShoppingOperation(action, prior),
    text,
    'NGN',
    prior
  );
  expect(resolved?.plan.budget).toBeNull();
  expect(resolved?.query.map((target) => target.budget?.amount)).toEqual([
    left,
    right,
  ]);
});
