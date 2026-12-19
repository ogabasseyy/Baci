import { afterEach, expect, it, vi } from 'vitest';
import { planShoppingTurn as plan } from './plan-shopping-turn';
import { shoppingProvider } from './shopping-provider';

const generate = vi.hoisted(() => vi.fn());
vi.mock('@/ai/generate-object-with-chain', () => ({
  generateObjectWithChain: generate,
}));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});
const decision = {
  intent: 'clarify',
  targets: [],
  priority: null,
  budget: null,
};
it.each([
  503, 404, 429, 400,
])('uses remaining time for one Flash-Lite fallback on overload or model retirement (%i)', async (statusCode) => {
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'fake-google');
  vi.stubEnv('OPENAI_API_KEY', 'fake-openai');
  generate
    .mockImplementationOnce(async (options) => {
      options.onProviderError?.(
        'google:gemini-3.1-flash-lite',
        { statusCode },
        true
      );
      throw new Error('Unavailable');
    })
    .mockResolvedValueOnce({ object: decision });
  const result = await planShoppingTurn({
    currency: 'NGN',
    messages: [{ role: 'user', content: 'Which iPhone is better for video?' }],
    timeoutMs: 3600,
  });
  if (statusCode === 503 || statusCode === 404) {
    expect(result).toEqual(decision);
    expect(generate).toHaveBeenCalledTimes(2);
    const second = generate.mock.calls[1][0];
    expect(second.chain.map((p: { name: string }) => p.name)).toEqual([
      'google:gemini-3.5-flash-lite',
    ]);
    expect(second.overallTimeoutMs).toBeLessThanOrEqual(3600);
  } else {
    expect(result).toBeNull();
    expect(generate).toHaveBeenCalledTimes(1);
  }
});
it('reserves standby time for a stalled Flash without attempting another primary', async () => {
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'fake-google');
  vi.stubEnv('OPENAI_API_KEY', '');
  vi.stubEnv('OPENAI_API_KEY_BACKUP', '');
  vi.stubEnv('META_MODEL_API_KEY', '');
  vi.stubEnv('EKAETTE_PUBLIC_QWEN_RECOVERY', 'false');
  generate
    .mockImplementationOnce(async (options) => {
      options.onProviderError(
        options.chain.at(-1).name,
        new DOMException('deadline', 'TimeoutError'),
        true
      );
      throw Error('expired');
    })
    .mockResolvedValueOnce({ object: decision });
  const answer = await planShoppingTurn({
    currency: 'NGN',
    messages: [{ role: 'user', content: 'How much is the iPhone 11?' }],
    timeoutMs: 4800,
  });
  expect(answer).toEqual(decision);
  expect(generate.mock.calls[0][0].shareRemainingTimeWithLastProvider).toBe(
    false
  );
  expect(generate.mock.calls[0][0].perProviderTimeoutMs).toBeLessThanOrEqual(
    3000
  );
  expect(
    generate.mock.lastCall?.[0].chain.map((p: { name: string }) => p.name)
  ).toEqual(['google:gemini-3.5-flash-lite']);
});

it('accepts a complete structured decision from standby without a third call', async () => {
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'fake-google');
  const clarify = { ...decision, missingDecisionInput: 'candidates' };
  generate
    .mockImplementationOnce(async (options) => {
      options.onProviderError(
        'google:gemini-3.1-flash-lite',
        { statusCode: 404 },
        true
      );
      throw Error('retired');
    })
    .mockResolvedValueOnce({
      object: clarify,
      providerName: 'google:gemini-3.5-flash-lite',
    });
  const answer = await planShoppingTurn({
    currency: 'NGN',
    messages: [
      { role: 'user', content: 'I am comparing two phones for battery life.' },
    ],
    timeoutMs: 4800,
  });
  expect(answer).toMatchObject({ ...clarify, priority: 'battery' });
  expect(generate).toHaveBeenCalledTimes(2);
});

function planShoppingTurn(input: Parameters<typeof plan>[0]) {
  return shoppingProvider.run(() => {
    shoppingProvider.setAdvice({
      action: 'recommend',
      priority: 'battery',
      subject: null,
    });
    return plan(input);
  });
}
it('reserves time for Gemini when both preceding providers stall', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'test-primary');
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'test-standby');
  vi.stubEnv('VERCEL_OIDC_TOKEN', 'test-token');
  vi.stubEnv('EKAETTE_PUBLIC_QWEN_RECOVERY', 'true');
  generate.mockResolvedValue({ object: decision });
  await shoppingProvider.run(async () => {
    shoppingProvider.setAdvice({
      action: 'compare',
      priority: 'camera',
      subject: null,
    });
    await plan({
      currency: 'NGN',
      messages: [{ role: 'user', content: 'Compare iPhone 12 and iPhone 13' }],
      timeoutMs: 6000,
    });
  });
  const opts = generate.mock.calls[0][0];
  expect(opts.chain.map((p: { name: string }) => p.name.split(':')[0])).toEqual(
    ['openai', 'qwen', 'google']
  );
  expect(
    opts.overallTimeoutMs - 2 * opts.perProviderTimeoutMs
  ).toBeGreaterThanOrEqual(1600);
});
it('keeps time for standby after quick failures and a long Flash attempt', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'fake');
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'fake');
  vi.stubEnv('EKAETTE_PUBLIC_QWEN_RECOVERY', 'true');
  vi.stubEnv('VERCEL_OIDC_TOKEN', 'fake');
  generate.mockResolvedValue({ object: decision });
  await shoppingProvider.run(async () => {
    shoppingProvider.setAdvice({
      action: 'recommend',
      priority: 'battery',
      subject: null,
    });
    await plan({
      currency: 'NGN',
      messages: [{ role: 'user', content: 'Which phone will last all day?' }],
      timeoutMs: 6000,
    });
  });
  const attempt = generate.mock.calls[0][0];
  expect(attempt.chain.at(-1).name).toContain('google:gemini');
  expect(attempt.shareRemainingTimeWithLastProvider).toBe(false);
  expect(
    attempt.overallTimeoutMs - attempt.perProviderTimeoutMs
  ).toBeGreaterThanOrEqual(1200);
});
