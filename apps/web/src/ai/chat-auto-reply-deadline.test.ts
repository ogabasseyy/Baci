import { afterEach, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  phone: vi.fn(),
  generate: vi.fn(),
  search: vi.fn(),
  research: vi.fn(),
  providers: vi.fn((): { name: string; model: object }[] => [
    { name: 'openai:gpt-6-sol', model: {} },
  ]),
  staging: vi.fn(() => true),
}));
const merchantId = '11111111-1111-4111-8111-111111111111';
vi.mock(
  '@/lib/ekaette-shopping/try-chatwoot-phone-shopping',
  async (original) => ({
    ...(await original<
      typeof import('@/lib/ekaette-shopping/try-chatwoot-phone-shopping')
    >()),
    tryChatwootPhoneShopping: mock.phone,
  })
);
vi.mock('@/ai/generate-object-with-chain', () => ({
  generateObjectWithChain: mock.generate,
}));
vi.mock('@/ai/chat-catalog-handlers', () => ({
  handleSearchProducts: mock.search,
}));
vi.mock('@/ai/ekaette-product-research', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ai/ekaette-product-research')>()),
  researchEkaetteProductSpecs: mock.research,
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
  ).resolves.toEqual({ ...checked, storeSlug: 'ogabassey' });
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

it('returns the generated answer without starting optional research after its deadline', async () => {
  const start = Date.now();
  const deadlineMs = start + 28_000;
  const time = vi.spyOn(Date, 'now').mockReturnValue(start);
  mock.phone.mockResolvedValueOnce(null);
  mock.search.mockResolvedValueOnce({
    products: [
      { name: 'iPhone 15', slug: 'iphone-15', price: 450000, stock: 2 },
    ],
    total: 1,
  });
  mock.generate.mockImplementationOnce(async () => {
    time.mockReturnValue(deadlineMs);
    return {
      object: {
        reply: 'I couldn’t verify a camera specification.',
        intent: 'details',
        researchTopic: 'camera',
        confidence: 0.9,
        needsHuman: false,
      },
    };
  });
  await expect(
    generateChatAutoReply({
      conversationId: 352,
      merchantId,
      question: 'Tell me about the iPhone 15 camera.',
      history: [],
      deadlineMs,
    })
  ).resolves.toMatchObject({
    ok: true,
    reply: { reply: 'I couldn’t verify a camera specification.' },
  });
  expect(mock.research).not.toHaveBeenCalled();
});

it('does not start a post-generation catalog query when the deadline has elapsed', async () => {
  vi.stubEnv('EKAETTE_CHATWOOT_CHECKOUT_ENABLED', 'true');
  const start = Date.now();
  const deadlineMs = start + 28_000;
  const time = vi.spyOn(Date, 'now').mockReturnValue(start);
  mock.phone.mockResolvedValueOnce(null);
  mock.search.mockResolvedValue({ products: [], total: 0 });
  mock.generate.mockImplementationOnce(async () => {
    time.mockReturnValue(deadlineMs);
    return {
      object: {
        reply: 'Let me look for a phone.',
        intent: 'recommend',
        catalogCategory: 'phones',
        confidence: 0.9,
        needsHuman: false,
      },
    };
  });
  await generateChatAutoReply({
    conversationId: 353,
    merchantId,
    question: 'Recommend a phone.',
    history: [],
    deadlineMs,
  });
  expect(
    mock.search.mock.calls.some(
      ([params]) => params.query === '' && params.category === 'phones'
    )
  ).toBe(false);
});

it('looks up the product resolved by the assistant from a natural purchase request', async () => {
  vi.stubEnv('EKAETTE_CHATWOOT_CHECKOUT_ENABLED', 'true');
  mock.search
    .mockResolvedValueOnce({
      products: [{ name: 'Another phone', price: 100, stock: 1 }],
    })
    .mockResolvedValueOnce({
      products: [
        {
          name: 'iPhone 13 (128GB, Used)',
          slug: 'iphone-13',
          price: 390500,
          stock: 2,
        },
      ],
    });
  mock.generate.mockResolvedValue({
    object: {
      confidence: 0.9,
      needsHuman: false,
      reply:
        'Sure! Here is the iPhone 13 — pick your option below and Review checkout will show your Pay Small Small options.',
      intent: 'add_to_cart',
      cartProductQuery: 'iPhone 13',
    },
  });
  const history = [
    {
      role: 'assistant' as const,
      content: 'iPhone 13 (128GB, Used)',
      productCard: true as const,
    },
    { role: 'assistant' as const, content: 'Payment guidance' },
  ];
  await expect(
    generateChatAutoReply({
      merchantId,
      conversationId: 354,
      history,
      question: 'okay i want to buy the 13 on pay small small',
    })
  ).resolves.toMatchObject({
    ok: true,
    cards: [{ slug: 'iphone-13' }],
    reply: {
      reply: expect.stringContaining('iPhone 13 (128GB, Used)'),
    },
  });
  expect(mock.search).toHaveBeenLastCalledWith(
    { query: 'iPhone 13' },
    expect.objectContaining({ merchantId: merchantId }),
    expect.any(AbortSignal)
  );
  expect(mock.generate).toHaveBeenCalledOnce();
});

it('only cards the catalog products selected in a multi-product recommendation', async () => {
  const catalog = [
    {
      id: 'one',
      name: 'iPhone 13',
      slug: 'iphone-13',
      category: 'Smartphones',
      brand: 'Apple',
      price: 385000,
      stock: 2,
      has_variants: true,
    },
    {
      id: 'two',
      name: 'iPhone 13 mini',
      slug: 'iphone-13-mini',
      category: 'Smartphones',
      brand: 'Apple',
      price: 352273,
      stock: 2,
    },
  ];
  mock.search
    .mockResolvedValueOnce({
      products: [{ ...catalog[0], category: 'Synthetic' }],
    })
    .mockResolvedValueOnce({ products: catalog });
  mock.generate.mockResolvedValue({
    object: {
      confidence: 0.9,
      needsHuman: false,
      reply: 'Here are two phones to compare.',
      intent: 'recommend',
      productSlugs: ['iphone-13', 'invented-phone', 'iphone-13-mini'],
      catalogCategory: 'smartphones',
    },
  });
  await expect(
    generateChatAutoReply({
      merchantId,
      conversationId: 355,
      history: [],
      question: 'Show me a few phones.',
    })
  ).resolves.toMatchObject({
    ok: true,
    storeSlug: 'ogabassey',
    cards: [
      {
        slug: 'iphone-13',
        brand: 'Apple',
        priceLabel: 'From ₦385,000',
        productPath: '/ogabassey/smartphones/iphone-13',
      },
      { slug: 'iphone-13-mini' },
    ],
  });
  expect(mock.search).toHaveBeenLastCalledWith(
    { query: '', category: 'smartphones' },
    expect.objectContaining({ merchantId: merchantId }),
    expect.any(AbortSignal)
  );
});
