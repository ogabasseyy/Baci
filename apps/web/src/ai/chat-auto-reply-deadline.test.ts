import { afterEach, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  phone: vi.fn(),
  generate: vi.fn(),
  search: vi.fn(),
  providers: vi.fn((): { name: string; model: object }[] => [
    { name: 'openai:gpt-6-luna', model: {} },
  ]),
  staging: vi.fn(() => true),
}));
const merchantId = '11111111-1111-4111-8111-111111111111';
vi.mock('@/lib/ekaette-shopping/try-chatwoot-phone-shopping', () => ({
  tryChatwootPhoneShopping: mock.phone,
}));
vi.mock('@/ai/generate-object-with-chain', () => ({
  generateObjectWithChain: mock.generate,
}));
vi.mock('@/ai/chat-catalog-handlers', () => ({
  handleSearchProducts: mock.search,
}));
vi.mock('@/lib/agentic/agentic-chat-tenant', () => ({
  resolveAgenticChatTenant: async () => ({
    merchantId,
    merchantSlug: 'ogabassey',
  }),
}));
vi.mock('@/lib/chatwoot/merchant-currency', () => ({
  loadChatwootMerchantCurrency: async () => ({ currency: 'NGN' }),
}));
vi.mock('@/config/oxygen-storefront-staging', () => ({
  isOxygenStorefrontStagingEnabled: mock.staging,
}));
vi.mock('@/app/api/chat/ogabassey-model-providers', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/app/api/chat/ogabassey-model-providers')
  >()),
  getOgabasseyPreferredProviders: mock.providers,
}));

import { generateChatAutoReply } from './chat-auto-reply';

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it('answers phone price and stock with checkout disabled and OpenAI unavailable', async () => {
  vi.stubEnv('EKAETTE_CHATWOOT_CHECKOUT_ENABLED', 'false');
  mock.staging.mockReturnValueOnce(false);
  mock.providers.mockReturnValueOnce([]);
  const checked = {
    ok: true,
    reply: { reply: 'The 128 GB iPhone 11 is in stock at ₦250,000.' },
    cards: [{ slug: 'iphone-11', storefrontOnly: true }],
  };
  mock.phone.mockResolvedValueOnce(checked);

  const question = 'Abeg how much una dey sell iPhone 11?';
  await expect(
    generateChatAutoReply({
      conversationId: 351,
      merchantId,
      question,
      history: [],
    })
  ).resolves.toEqual(checked);
  expect(mock.phone).toHaveBeenCalledWith(
    expect.objectContaining({ question, viewOnly: true })
  );
  expect(mock.generate).not.toHaveBeenCalled();
});

it('gives the fallback model the time left after phone planning and catalog lookup', async () => {
  const start = Date.now();
  const time = vi.spyOn(Date, 'now').mockReturnValue(start);
  mock.phone.mockImplementationOnce(async () => {
    time.mockReturnValue(start + 5000);
    return null;
  });
  mock.search.mockImplementationOnce(async () => {
    time.mockReturnValue(start + 14000);
    return {
      products: [{ name: 'iPhone 15', price: 450000, stock: 2 }],
      total: 1,
    };
  });
  mock.generate.mockResolvedValueOnce({
    object: { reply: 'Available.', confidence: 0.9, needsHuman: false },
  });
  await expect(
    generateChatAutoReply({
      conversationId: 350,
      merchantId,
      question: 'Do you have an iPhone 15?',
      history: [],
      deadlineMs: start + 28000,
    })
  ).resolves.toMatchObject({ ok: true });
  expect(mock.generate.mock.calls[0][0].overallTimeoutMs).toBe(14000);
});
