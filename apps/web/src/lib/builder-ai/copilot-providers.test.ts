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
  for (const value of ['0', '-1', '1.5', '100oops', '']) {
    vi.stubEnv('BACI_COPILOT_MONTHLY_CENTS', value);
    expect(copilotProviders().providers).toEqual([]);
  }
  vi.stubEnv('OPENAI_API_KEY', '');
  vi.stubEnv('BACI_COPILOT_MONTHLY_CENTS', '500');
  expect(copilotProviders().providers).toEqual([]);
});
