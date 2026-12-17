import { afterEach, expect, it, vi } from 'vitest';
import { planShoppingTurn } from './plan-shopping-turn';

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
  await planShoppingTurn({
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
    'google:gemini-2.5-flash'
  );
  expect(
    options.promptForProvider?.('openai:gpt-6-sol') ?? options.prompt
  ).toContain('battery life');
  for (const name of ['qwen:model', 'google:gemini-2.5-flash'])
    expect(options.promptForProvider?.(name) ?? options.prompt).not.toContain(
      'battery life'
    );
});
