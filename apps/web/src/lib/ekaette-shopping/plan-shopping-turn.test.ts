import { expect, it, vi } from 'vitest';
import { planShoppingTurn } from './plan-shopping-turn';

const mock = vi.hoisted(() => ({ generate: vi.fn(), providers: vi.fn() }));
vi.mock('@/ai/generate-object-with-chain', () => ({
  generateObjectWithChain: mock.generate,
}));
vi.mock('@/app/api/chat/ogabassey-model-providers', () => ({
  OGABASSEY_MODEL_PROVIDER_OPTIONS: {},
  getOgabasseyPreferredProviders: mock.providers,
}));

it('asks the model to update a bounded shopping state and excludes an earlier personal turn', async () => {
  const state = {
    version: 1 as const,
    targets: [
      { model: 'iphone 15', storage: [], colors: ['blue'], conditions: [] },
    ],
    budget: null,
  };
  const result = {
    intent: 'lookup',
    targets: [{ ...state.targets[0], colors: [] }],
    budget: null,
    priority: null,
  };
  mock.providers.mockReturnValue([{ name: 'openai:test' }]);
  mock.generate.mockResolvedValue({ object: result });
  await expect(
    planShoppingTurn({
      currency: 'NGN',
      messages: [
        { role: 'user', content: 'My email is shopper@example.invalid' },
        { role: 'user', content: 'Show me a blue iPhone 15' },
        { role: 'user', content: 'Any colour is fine now' },
      ],
      prior: state,
      timeoutMs: 3000,
    })
  ).resolves.toEqual(result);
  const call = mock.generate.mock.calls[0][0];
  expect(call.prompt).toContain('Any colour is fine now');
  expect(call.prompt).not.toContain('shopper@example.invalid');
});

it('plans an explanation from the prior rationale without copying stale catalog facts', async () => {
  mock.generate.mockClear();
  mock.providers.mockReturnValue([{ name: 'openai:test' }]);
  mock.generate.mockResolvedValue({ object: { intent: 'recommend' } });
  await planShoppingTurn({
    currency: 'NGN',
    messages: [
      { role: 'user', content: 'Compare iPhone 15 and Galaxy S24 for photos' },
      {
        role: 'assistant',
        content:
          'iPhone 15 — In stock, ₦750,000.\n\nThe wider lens works better for group photos. It was quoted at 500,000 NGN.',
      },
      { role: 'user', content: 'Why?' },
    ],
    timeoutMs: 3000,
  });
  const prompt = mock.generate.mock.calls[0][0].prompt;
  expect(prompt).toContain('The wider lens works better for group photos.');
  expect(prompt).not.toContain('750,000');
  expect(prompt).not.toContain('500,000');
  expect(prompt).not.toContain('In stock');
});

it('leaves routing to the existing fallback when generation fails', async () => {
  mock.providers.mockReturnValue([{ name: 'openai:test' }]);
  mock.generate.mockRejectedValueOnce(new Error('Provider unavailable'));
  await expect(
    planShoppingTurn({
      currency: 'NGN',
      messages: [{ role: 'user', content: 'How much is the iPhone 15?' }],
      timeoutMs: 3000,
    })
  ).resolves.toBeNull();
});
