import { afterEach, expect, it, vi } from 'vitest';
import { planShoppingTurn } from './plan-shopping-turn';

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
  503, 429, 400,
])('uses remaining time for one Flash-Lite fallback on temporary overload only (%i)', async (statusCode) => {
  vi.stubEnv('GOOGLE_GENAI_API_KEY', 'fake-google');
  vi.stubEnv('OPENAI_API_KEY', 'fake-openai');
  generate
    .mockImplementationOnce(async (options) => {
      options.onProviderError?.(
        'google:gemini-2.5-flash',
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
  if (statusCode === 503) {
    expect(result).toEqual(decision);
    expect(generate).toHaveBeenCalledTimes(2);
    const second = generate.mock.calls[1][0];
    expect(second.chain.map((p: { name: string }) => p.name)).toEqual([
      'google:gemini-2.5-flash-lite',
    ]);
    expect(second.overallTimeoutMs).toBeLessThanOrEqual(3600);
  } else {
    expect(result).toBeNull();
    expect(generate).toHaveBeenCalledTimes(1);
  }
});
