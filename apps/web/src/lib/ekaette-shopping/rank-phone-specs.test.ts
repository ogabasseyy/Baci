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
it('can choose an eligible phone using only the verified manufacturer evidence', async () => {
  const make = (productName: string, summary: string) => ({
    productName,
    summary,
    topic: 'camera specifications' as const,
    source: 'https://apple.com/iphone',
  });
  mocks.providers.mockReturnValue([{ name: 'openai:test' }]);
  mocks.generate.mockResolvedValue({ object: { preferred: 1 } });
  await expect(
    rankPhoneSpecs(
      [
        make('iPhone 11', 'Two cameras'),
        make('iPhone 15 Pro', 'Three cameras including a telephoto lens'),
      ],
      new AbortController().signal,
      1000
    )
  ).resolves.toBe(1);
  expect(mocks.generate.mock.calls[0][0].prompt).toContain('telephoto lens');
});
