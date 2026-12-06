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
