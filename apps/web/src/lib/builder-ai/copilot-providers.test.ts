import { generateText, Output } from 'ai';
import { afterEach, expect, it, vi } from 'vitest';
import { copilotProviders } from './copilot-providers';
import { hasCanonicalBuilderAiProviderOrder } from './has-canonical-builder-ai-provider-order';

const { reserve, transport } = vi.hoisted(() => ({
  reserve: vi.fn(),
  transport: vi.fn(),
}));
vi.mock('@/lib/redis', () => ({ getRedis: () => ({ eval: reserve }) }));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});
function edit() {
  vi.stubEnv('OPENAI_API_KEY', 'synthetic');
  vi.stubEnv('BACI_COPILOT_MONTHLY_CENTS', '500');
  vi.stubGlobal('fetch', transport);
  const { providers } = copilotProviders();
  expect(hasCanonicalBuilderAiProviderOrder(providers)).toBe(true);
  return generateText({
    model: providers[0].model,
    prompt: 'Return JSON only',
    output: Output.json(),
    maxOutputTokens: 6144,
    maxRetries: 0,
  });
}
it('reserves before each paid call and uses the direct OpenAI JSON transport', async () => {
  reserve.mockResolvedValue(1);
  transport.mockResolvedValue(
    Response.json({
      id: 'synthetic',
      created: 1,
      model: 'gpt-5.4-mini',
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: '{"summary":"ok"}' },
          finish_reason: 'stop',
        },
      ],
    })
  );
  expect((await edit()).output).toEqual({ summary: 'ok' });
  expect(reserve).toHaveBeenCalledTimes(1);
  expect(reserve.mock.invocationCallOrder[0]).toBeLessThan(
    transport.mock.invocationCallOrder[0]
  );
  expect(transport.mock.calls[0][0]).toBe(
    'https://api.openai.com/v1/chat/completions'
  );
  expect(JSON.parse(transport.mock.calls[0][1].body)).toMatchObject({
    model: 'gpt-5.4-mini',
    max_completion_tokens: 6144,
  });
});
it('denies exhausted budgets or unavailable accounting before network access', async () => {
  reserve.mockResolvedValueOnce(0).mockRejectedValueOnce(new Error('offline'));
  await expect(edit()).rejects.toThrow();
  await expect(edit()).rejects.toThrow();
  expect(transport).not.toHaveBeenCalled();
});
it('rejects malformed limits and missing credentials', () => {
  vi.stubEnv('OPENAI_API_KEY', 'synthetic');
  vi.stubEnv('OPENAI_API_KEY_BACKUP', '');
  for (const value of ['0', '-1', '1.5', '100oops', '']) {
    vi.stubEnv('BACI_COPILOT_MONTHLY_CENTS', value);
    expect(copilotProviders().providers).toEqual([]);
  }
  vi.stubEnv('OPENAI_API_KEY', '');
  vi.stubEnv('BACI_COPILOT_MONTHLY_CENTS', '500');
  expect(copilotProviders().providers).toEqual([]);
});
it.each([
  401, 429,
])('retries %i once with the backup key under the same cap', async (status) => {
  vi.stubEnv('OPENAI_API_KEY_BACKUP', 'second');
  reserve.mockResolvedValue(1);
  transport
    .mockResolvedValueOnce(new Response(null, { status }))
    .mockResolvedValueOnce(new Response(null, { status: 429 }));
  await expect(edit()).rejects.toThrow();
  expect(transport).toHaveBeenCalledTimes(2);
  expect(
    new Headers(transport.mock.calls[1][1].headers).get('authorization')
  ).toBe('Bearer second');
  expect(reserve.mock.calls[0]).toEqual(reserve.mock.calls[1]);
});
it('blocks a fallback when only the first call fits the budget', async () => {
  vi.stubEnv('OPENAI_API_KEY_BACKUP', 'second');
  reserve.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
  transport.mockResolvedValue(new Response(null, { status: 429 }));
  await expect(edit()).rejects.toThrow();
  expect(reserve).toHaveBeenCalledTimes(2);
  expect(transport).toHaveBeenCalledTimes(1);
});
it('never tries the backup for a local denial or an ambiguous timeout', async () => {
  vi.stubEnv('OPENAI_API_KEY_BACKUP', 'second');
  reserve.mockResolvedValueOnce(0).mockResolvedValueOnce(1);
  await expect(edit()).rejects.toThrow();
  expect(transport).not.toHaveBeenCalled();
  transport.mockRejectedValueOnce(new Error('timeout'));
  await expect(edit()).rejects.toThrow();
  expect(transport).toHaveBeenCalledTimes(1);
});

it('limits a backup-only deployment to ten dollars per month', async () => {
  vi.stubEnv('OPENAI_API_KEY', '');
  vi.stubEnv('OPENAI_API_KEY_BACKUP', 'second');
  vi.stubEnv('BACI_COPILOT_MONTHLY_CENTS', '2000');
  reserve.mockResolvedValue(0);
  await expect(
    generateText({
      model: copilotProviders().providers[0].model,
      prompt: 'Return JSON only',
      maxOutputTokens: 6144,
      maxRetries: 0,
    })
  ).rejects.toThrow();
  expect(reserve.mock.calls[0][2][1]).toBe(10000000);
  expect(transport).not.toHaveBeenCalled();
});
