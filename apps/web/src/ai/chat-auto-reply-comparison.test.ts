import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  generate: vi.fn(),
  search: vi.fn(),
  tenant: vi.fn(),
  currency: vi.fn(),
  rateLimit: vi.fn(),
  preferredProviders: vi.fn(),
}));
vi.mock('@/app/api/chat/ogabassey-model-providers', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/app/api/chat/ogabassey-model-providers')
  >()),
  getOgabasseyPreferredProviders: mocks.preferredProviders,
}));
vi.mock('@/ai/generate-object-with-chain', () => ({
  generateObjectWithChain: mocks.generate,
}));
vi.mock('@/ai/chat-catalog-handlers', () => ({
  handleSearchProducts: mocks.search,
}));
vi.mock('@/ai/provider', async (importOriginal) => ({
  sanitizePromptInput: (await importOriginal<typeof import('@/ai/provider')>())
    .sanitizePromptInput,
  AI_RATE_LIMITS: {
    chatAutoReplyConversation: { requests: 6, windowMs: 60_000 },
    chatAutoReplyMerchant: { requests: 60, windowMs: 60_000 },
  },
  checkRateLimit: mocks.rateLimit,
}));
vi.mock('@/lib/agentic/agentic-chat-tenant', () => ({
  resolveAgenticChatTenant: mocks.tenant,
}));
vi.mock('@/lib/chatwoot/merchant-currency', () => ({
  loadChatwootMerchantCurrency: mocks.currency,
}));

import { generateChatAutoReply } from './chat-auto-reply';

const MERCHANT = '11111111-1111-4111-8111-111111111111';
const openai = { name: 'openai:gpt-6-luna', model: {} };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.preferredProviders.mockReturnValue([openai]);
  mocks.rateLimit.mockReturnValue({ allowed: true, remaining: 5, resetIn: 1 });
  mocks.tenant.mockResolvedValue({
    merchantId: MERCHANT,
    merchantSlug: 'ogabassey',
  });
  mocks.currency.mockResolvedValue({ currency: 'NGN' });
});

afterEach(() => vi.unstubAllEnvs());

describe('generateChatAutoReply comparison assembly', () => {
  it('hands over before answering when the resolved store has no slug', async () => {
    mocks.tenant.mockResolvedValueOnce({
      merchantId: MERCHANT,
      merchantSlug: '',
    });

    await expect(
      generateChatAutoReply({
        merchantId: MERCHANT,
        conversationId: 7,
        question: 'Which phone should I buy?',
        history: [],
      })
    ).resolves.toEqual({ ok: false, reason: 'unavailable' });
    expect(mocks.search).not.toHaveBeenCalled();
    expect(mocks.generate).not.toHaveBeenCalled();
  });

  it('assembles a comparisonCard when multi-product recommendations return 2+ cards', async () => {
    vi.stubEnv('EKAETTE_CHATWOOT_CHECKOUT_ENABLED', 'true');
    mocks.search.mockResolvedValueOnce({
      products: [
        {
          id: 'p-13',
          name: 'iPhone 13',
          slug: 'iphone-13',
          brand: 'Apple',
          category: 'Smartphones',
          price: 385_000,
          stock: 3,
          has_variants: true,
        },
        {
          id: 'p-s24',
          name: 'Samsung Galaxy S24',
          slug: 'samsung-galaxy-s24',
          brand: 'Samsung',
          category: 'Smartphones',
          price: 690_000,
          stock: 2,
          has_variants: false,
        },
      ],
      total: 2,
    });
    mocks.generate.mockResolvedValueOnce({
      object: {
        reply:
          'Here is a quick comparison:\n- iPhone 13: starts from ₦385,000\n- Samsung Galaxy S24: ₦690,000',
        confidence: 0.9,
        needsHuman: false,
        intent: 'recommend',
        productSlugs: ['iphone-13', 'samsung-galaxy-s24'],
        suggestions: ['compare_products'],
      },
      providerName: 'openai:gpt-6-luna',
    });

    const result = await generateChatAutoReply({
      merchantId: MERCHANT,
      conversationId: 7,
      question: 'Compare iPhone 13 and Samsung Galaxy S24',
      history: [{ role: 'user', content: 'hi' }],
    });

    expect(result).toMatchObject({
      ok: true,
      cards: [{ slug: 'iphone-13' }, { slug: 'samsung-galaxy-s24' }],
      comparisonCard: {
        title: 'Compare options',
        items: [
          expect.objectContaining({
            slug: 'iphone-13',
            priceLabel: 'From ₦385,000',
            availability: 'check_options',
          }),
          expect.objectContaining({
            slug: 'samsung-galaxy-s24',
            priceLabel: '₦690,000',
            availability: 'in_stock',
          }),
        ],
      },
      suggestions: ['compare_products'],
    });
  });
});
