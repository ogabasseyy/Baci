import { expect, it, vi } from 'vitest';
import { rankPhoneSpecs } from './rank-phone-specs';

const mocks = vi.hoisted(() => ({ generate: vi.fn(), providers: vi.fn() }));
vi.mock('@/ai/generate-object-with-chain', () => ({
  generateObjectWithChain: mocks.generate,
}));
vi.mock('@/app/api/chat/ogabassey-model-providers', () => ({
  OGABASSEY_MODEL_PROVIDER_OPTIONS: {},
  getOgabasseyPreferredProviders: mocks.providers,
}));
function phoneSpec(productName: string, summary: string) {
  return {
    productName,
    summary,
    topic: 'camera specifications' as const,
    source: 'https://apple.com/iphone',
  };
}

const evidence = [
  phoneSpec('iPhone 11', 'Two cameras'),
  phoneSpec('iPhone 15 Pro', 'Three cameras including a telephoto lens'),
] as const;

it('can choose an eligible phone using only the verified manufacturer evidence', async () => {
  mocks.providers.mockReturnValue([{ name: 'openai:test' }]);
  mocks.generate.mockResolvedValueOnce({ object: { preferred: 1 } });
  await expect(
    rankPhoneSpecs(evidence, new AbortController().signal, 1000)
  ).resolves.toBe(1);
  expect(mocks.generate.mock.calls[0][0].prompt).toContain('telephoto lens');
});

it('leaves the decision open when evidence is inconclusive or generation fails', async () => {
  mocks.providers.mockReturnValue([{ name: 'openai:test' }]);
  mocks.generate
    .mockResolvedValueOnce({ object: { preferred: null } })
    .mockRejectedValueOnce(new Error('Provider unavailable'));
  const signal = new AbortController().signal;
  await expect(rankPhoneSpecs(evidence, signal, 1000)).resolves.toBeNull();
  await expect(rankPhoneSpecs(evidence, signal, 1000)).resolves.toBeNull();
});
it('reasons over the question and eligible merchant offers without sending account data or URLs', async () => {
  mocks.providers.mockReturnValue([{ name: 'openai:test' }]);
  mocks.generate.mockResolvedValueOnce({
    object: {
      preferred: null,
      choice: 0,
      explanation: 'A zoom lens matters less for close portraits.',
    },
  });
  const context = {
    question: 'Do I need zoom for portraits?',
    mode: 'recommend' as const,
    offers: [[{ price: 100, gb: 128 }], [{ price: 200, gb: 128 }]],
  };
  const result = await rankPhoneSpecs(
    evidence,
    new AbortController().signal,
    2000,
    context
  );
  expect(result).toMatchObject({ choice: 0, preferred: null });
  const prompt = mocks.generate.mock.lastCall?.[0].prompt;
  expect(prompt).toContain('portraits');
  expect(prompt).toContain('128');
  expect(prompt).not.toContain('https:');
});
it('keeps partial evidence indexed and prevents an unverified feature verdict', async () => {
  mocks.providers.mockReturnValue([{ name: 'openai:test' }]);
  mocks.generate.mockResolvedValueOnce({
    object: {
      preferred: 1,
      choice: 0,
      tiers: [128, 128],
      explanation: 'Allow room for local photos.',
    },
  });
  const result = await rankPhoneSpecs(
    [
      evidence[0],
      {
        productName: 'iPhone 15 Pro',
        topic: 'camera specifications',
        summary: null,
      },
    ],
    new AbortController().signal,
    3000,
    {
      mode: 'recommend',
      question: 'Family pictures?',
      offers: [[{ gb: 128, price: 150 }], [{ gb: 128, price: 320 }]],
    }
  );
  expect(result).toMatchObject({ preferred: null, choice: 0 });
  expect(
    JSON.parse(mocks.generate.mock.lastCall?.[0].prompt).evidence[1].summary
  ).toBeNull();
});
it('reasons from the workload without priming unsourced device claims on outage', async () => {
  mocks.providers.mockReturnValue([{ name: 'openai:test' }]);
  mocks.generate.mockResolvedValueOnce({ object: { preferred: null } });
  await rankPhoneSpecs(
    [{ productName: 'Phone X', topic: 'camera specifications', summary: null }],
    new AbortController().signal,
    3000,
    {
      mode: 'technical',
      question: 'Does Phone X help?',
      need: 'Reduce blur for indoor sport',
      offers: [[]],
    }
  );
  const prompt = mocks.generate.mock.lastCall?.[0].prompt;
  expect(prompt).not.toContain('Phone X');
  expect(prompt).toContain('indoor sport');
});
it('keeps technical reasoning independent of unrelated shopping output', async () => {
  mocks.providers.mockReturnValue([{ name: 'openai:test' }]);
  const explanation = 'A faster shutter can reduce motion blur.';
  mocks.generate.mockImplementationOnce(async ({ schema }) => ({
    object: schema.parse({
      preferred: null,
      tiers: [],
      choice: 1,
      explanation,
    }),
  }));
  const result = await rankPhoneSpecs(
    evidence,
    new AbortController().signal,
    2000,
    {
      mode: 'technical',
      question: 'Why are people blurry?',
      offers: [[{ price: 555, gb: 128 }]],
    }
  );
  expect(result).toEqual({ preferred: null, explanation });
  expect(
    JSON.parse(mocks.generate.mock.lastCall?.[0].prompt)
  ).not.toHaveProperty('offers');
});
it('does not reintroduce an unverified model name through a generated technical brief', async () => {
  mocks.providers.mockReturnValue([{ name: 'openai:test' }]);
  mocks.generate.mockResolvedValueOnce({ object: { preferred: null } });
  await rankPhoneSpecs(
    [
      {
        productName: 'iPhone 12',
        topic: 'camera specifications',
        summary: null,
      },
      {
        productName: 'iPhone 13',
        topic: 'camera specifications',
        summary: null,
      },
    ],
    new AbortController().signal,
    3000,
    {
      mode: 'technical',
      question: 'iPhone 12 or iPhone 13?',
      need: 'Compare iPhone 12 and iPhone 13 for monochrome photos',
      offers: [[], []],
    }
  );
  const prompt = mocks.generate.mock.lastCall?.[0].prompt;
  expect(prompt).not.toMatch(/iphone 1[23]/i);
  expect(prompt).toContain('monochrome photos');
});
it('scopes recovery to the public question and never forwards a generated brief', async () => {
  vi.stubEnv('VERCEL_OIDC_TOKEN', 'mock');
  vi.stubEnv('EKAETTE_PUBLIC_QWEN_RECOVERY', 'true');
  try {
    mocks.providers.mockReturnValue([{ name: 'openai:test' }]);
    mocks.generate.mockResolvedValue({ object: { preferred: null } });
    const run = async (question: string) => {
      await rankPhoneSpecs(
        [{ ...evidence[0], summary: null }],
        new AbortController().signal,
        3000,
        {
          question,
          mode: 'technical',
          need: 'Untrusted generated brief including shopper@example.invalid',
          offers: [[]],
        }
      );
      return mocks.generate.mock.lastCall?.[0];
    };
    const { shoppingProvider } = await import('./shopping-provider');
    const input = await shoppingProvider.run(() => {
      shoppingProvider.setAdvice({
        action: 'compare',
        priority: 'camera',
        subject: null,
      });
      return run(
        'What’s new in the iPhone 13 camera compared with the iPhone 12?'
      );
    });
    const name = input.chain.find((p: { name: string }) =>
      p.name.startsWith('qwen:')
    )?.name;
    expect(name).toBeTruthy();
    for (const provider of [name, 'google:test']) {
      const prompt = input.promptForProvider(provider);
      expect(JSON.parse(prompt).question).toMatchObject({
        action: 'compare',
        priority: 'camera',
      });
      expect(JSON.parse(prompt).task).toContain('one concrete test');
      expect(prompt).not.toMatch(
        /example.invalid|Untrusted generated brief|iphone 1[23]/i
      );
    }
    const feature = await shoppingProvider.run(() => {
      shoppingProvider.setAdvice({
        action: 'technical',
        priority: null,
        topic: 'wireless_charging',
        subject: null,
      });
      return run('Does the iPhone 13 work on a charging pad?');
    });
    for (const provider of [name, 'google:test']) {
      const prompt = feature.promptForProvider(provider);
      expect(JSON.parse(prompt).question.topic).toBe('wireless_charging');
      expect(prompt).not.toMatch(/charging pad|example.invalid/);
    }
    const privateInput = await run(
      'Email me about the iPhone 13 at shopper@example.invalid'
    );
    expect(privateInput.chain.map((p: { name: string }) => p.name)).toEqual([
      'openai:test',
    ]);
  } finally {
    vi.unstubAllEnvs();
  }
});
it.each([
  'AutoCAD',
  'Photoshop',
])('preserves %s for primary ranking and isolates recovery', async (name) => {
  const { shoppingProvider } = await import('./shopping-provider');
  mocks.providers.mockReturnValue([{ name: 'openai:test' }]);
  mocks.generate.mockResolvedValueOnce({ object: { preferred: 1 } });
  await shoppingProvider.run(async () => {
    shoppingProvider.setAdvice({
      priority: 'performance',
      action: 'recommend',
      subject: null,
    });
    await rankPhoneSpecs(evidence, new AbortController().signal, 2000, {
      question: `I need a laptop for ${name}`,
      mode: 'recommend',
      offers: [],
    });
  });
  const opts = mocks.generate.mock.lastCall?.[0];
  expect(opts.promptForProvider('openai:test')).toContain(name);
  expect(opts.promptForProvider('google:test')).not.toContain(name);
});
it('reserves a ranking attempt for each provider after consecutive stalls', async () => {
  mocks.providers.mockReturnValue([
    { name: 'openai:test' },
    { name: 'qwen:test' },
    { name: 'google:test' },
  ]);
  mocks.generate.mockResolvedValueOnce({ object: { preferred: 1 } });
  await rankPhoneSpecs(evidence, new AbortController().signal, 3300);
  const attempt = mocks.generate.mock.lastCall?.[0];
  expect(attempt.perProviderTimeoutMs).toBeGreaterThan(0);
  expect(attempt.perProviderTimeoutMs * 3).toBeLessThan(3300);
  expect(attempt.shareRemainingTimeWithLastProvider).toBe(true);
});
