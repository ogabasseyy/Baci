import { afterEach, expect, it, vi } from 'vitest';
import { getOgabasseyPreferredProviders } from '@/app/api/chat/ogabassey-model-providers';
import { shoppingModels } from './shopping-model-chain';

afterEach(() => vi.unstubAllEnvs());
it('orders both OpenAI credentials before public Gemini without changing checkout', () => {
  vi.stubEnv('OPENAI_API_KEY', 'fake-primary');
  vi.stubEnv('OPENAI_API_KEY_BACKUP', 'fake-backup');
  vi.stubEnv('GEMINI_API_KEY', 'fake-gemini');
  vi.stubEnv('META_MODEL_API_KEY', '');
  expect(
    shoppingModels([
      { role: 'user', content: 'Compare an iPhone 12 with a 13' },
    ]).map((p) => p.name)
  ).toEqual(['openai:gpt-6-sol', 'google:gemini-2.5-flash']);
  expect(getOgabasseyPreferredProviders().map((p) => p.name)).toEqual([
    'openai:gpt-6-sol',
  ]);
});
it.each([
  'My email is customer@example.org',
  'Where is my order?',
  'My phone number is 08011234567',
])('does not extend the provider scope for sensitive turns %s', (content) => {
  vi.stubEnv('GEMINI_API_KEY', 'fake-gemini');
  expect(
    shoppingModels([{ role: 'user', content }]).find((p) =>
      p.name.startsWith('google:')
    )
  ).toBeUndefined();
});
it('uses the temporary Qwen route only for admitted public decisions, after Sol and before Gemini', () => {
  vi.stubEnv('OPENAI_API_KEY', 'fake-primary');
  vi.stubEnv('OPENAI_API_KEY_BACKUP', 'fake-backup');
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'fake-google');
  vi.stubEnv('VERCEL_OIDC_TOKEN', 'test-token');
  vi.stubEnv('EKAETTE_PUBLIC_QWEN_RECOVERY', 'true');
  vi.stubEnv('META_MODEL_API_KEY', '');
  const models = (content: string) =>
    shoppingModels([{ role: 'user', content }]).map((p) => p.name);
  expect(models('How much is the iPhone 11?')).toEqual([
    'openai:gpt-6-sol',
    'qwen:alibaba/qwen3.5-flash',
    'google:gemini-2.5-flash',
  ]);
  expect(models('My email is someone@example.org')).toEqual([
    'openai:gpt-6-sol',
  ]);
  expect(models('Where is my order?')).toEqual(['openai:gpt-6-sol']);
  vi.stubEnv('EKAETTE_PUBLIC_QWEN_RECOVERY', 'false');
  expect(models('Compare these phones')).not.toContain(
    'qwen:alibaba/qwen3.5-flash'
  );
});
it.each([
  'What is my wallet balance?',
  'My card was charged twice',
  'My card was charged twice for an iPhone 13',
  'Update my account',
  'My PIN is 1234',
  'iPhone 11 080123 45678',
  'iPhone 13 897565',
  'Can I change the bank on my phone?',
])('keeps support data off public recovery even after product questions: %s', (content) => {
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'fake');
  vi.stubEnv('VERCEL_OIDC_TOKEN', 'fake');
  vi.stubEnv('EKAETTE_PUBLIC_QWEN_RECOVERY', 'true');
  expect(
    shoppingModels([
      { role: 'user', content: 'Show me the iPhone 13' },
      { role: 'user', content },
    ]).some((p) => /^(qwen|google):/.test(p.name))
  ).toBe(false);
});

it('does not discount ambiguous codes as currency when checking disclosure', async () => {
  const { publicShoppingScope } = await import('./public-shopping-scope');
  const admit = (content: string) =>
    publicShoppingScope([{ role: 'user', content }]);
  expect(admit('iPhone 13 897565')).toBe(false);
  expect(admit('iPhone 13 080123 45678')).toBe(false);
  expect(admit('iPhone 13 under ₦500000')).toBe(true);
  expect(admit('iPhone 13 under 500k')).toBe(true);
});
it('uses each Vercel function request identity for the Qwen gateway, without a build token', async () => {
  const { generateText } = await import('ai');
  vi.stubEnv('EKAETTE_PUBLIC_QWEN_RECOVERY', 'true');
  vi.stubEnv('VERCEL_OIDC_TOKEN', undefined);
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'fake-google');
  let runtimeToken: string | undefined = 'first-request';
  const get = vi.fn(() => ({
    headers: { 'x-vercel-oidc-token': runtimeToken },
  }));
  vi.stubGlobal(Symbol.for('@vercel/request-context'), { get });
  const request = vi.fn(async (_url: unknown, _init?: RequestInit) =>
    Response.json({
      id: 'reply',
      model: 'test',
      created: 1,
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: 'ok' },
          finish_reason: 'stop',
        },
      ],
    })
  );
  vi.stubGlobal('fetch', request);
  try {
    const providers = () =>
      shoppingModels([
        { role: 'user', content: 'Compare iPhone 12 and iPhone 13' },
      ]);
    for (const expected of ['first-request', 'next-request']) {
      runtimeToken = expected;
      const entry = providers().find((p) => p.name.startsWith('qwen:'));
      if (!entry) throw new Error('Missing Qwen in Vercel function');
      await generateText({ model: entry.model, prompt: 'test', maxRetries: 0 });
      expect(
        new Headers(request.mock.lastCall?.[1]?.headers).get('authorization')
      ).toBe(`Bearer ${expected}`);
      vi.stubEnv('VERCEL_OIDC_TOKEN', 'old-build-identity');
    }
    const [url, init] = request.mock.calls[0];
    expect(String(url)).toBe(
      'https://ai-gateway.vercel.sh/v1/chat/completions'
    );
    expect(JSON.parse(String(init?.body))).toMatchObject({
      model: 'alibaba/qwen3.5-flash',
      temperature: 0,
    });
    runtimeToken = undefined;
    vi.stubEnv('VERCEL_OIDC_TOKEN', undefined);
    const names = providers().map((p) => p.name);
    expect(names).not.toContain('qwen:alibaba/qwen3.5-flash');
    expect(names).toContain('google:gemini-2.5-flash');
    get.mockClear();
    shoppingModels([{ role: 'user', content: 'What is my wallet balance?' }]);
    vi.stubEnv('EKAETTE_PUBLIC_QWEN_RECOVERY', 'false');
    providers();
    expect(get).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});
