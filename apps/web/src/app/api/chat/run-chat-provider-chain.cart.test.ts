import { expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  generateText: vi.fn(),
  createTools: vi.fn(() => ({
    searchProducts: { description: 'Search' },
    addToCart: { description: 'Cart' },
  })),
}));

vi.mock('ai', () => ({ generateText: mocks.generateText }));
vi.mock('./chat-tool-runtime', () => ({
  createAiSdkAgenticChatTools: mocks.createTools,
}));
vi.mock('@/ai/text-provider-chain', () => ({
  getTextProviderChain: () => [
    { model: { id: 'gemini' }, name: 'google:gemini-2.5-flash' },
  ],
}));

import { runChatProviderChain } from './run-chat-provider-chain';

it('limits catalog cards to product links for product-page-only clients', async () => {
  mocks.generateText.mockResolvedValue({ text: 'Open the product page.' });
  await runChatProviderChain({
    abortSignal: new AbortController().signal,
    agenticCheckoutEnabled: true,
    cartCardsEnabled: false,
    currency: { code: 'NGN', locale: 'en-NG', symbol: '₦' },
    merchantName: 'Ogabassey',
    messages: [{ role: 'user', content: 'Add an iPhone to my cart' }],
    sessionId: 'test-session',
    timeoutMs: 30_000,
  });
  const options = mocks.generateText.mock.calls[0][0];
  expect(options.tools).toHaveProperty('searchProducts');
  expect(options.tools).not.toHaveProperty('addToCart');
  expect(options.system).toContain('open the product page');
});
