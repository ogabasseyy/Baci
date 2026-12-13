import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  generate: vi.fn(),
  search: vi.fn(),
  tenant: vi.fn(),
  currency: vi.fn(),
  rateLimit: vi.fn(),
  preferredProviders: vi.fn(),
  oxygenMerchantAvailable: vi.fn(async () => false),
}));

vi.mock('@/lib/payments/oxygen/chat-availability', () => ({
  isChatOxygenMerchantAvailable: mocks.oxygenMerchantAvailable,
}));
vi.mock('@/lib/supabase/anon', () => ({
  createAnonClient: () => ({}),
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

describe('generateChatAutoReply Oxygen guidance admission', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.preferredProviders.mockReturnValue([openai]);
    mocks.rateLimit.mockReturnValue({
      allowed: true,
      remaining: 5,
      resetIn: 1,
    });
    mocks.tenant.mockResolvedValue({
      merchantId: MERCHANT,
      merchantSlug: 'demo',
    });
    mocks.currency.mockResolvedValue({ currency: 'NGN' });
    mocks.search.mockResolvedValue({
      products: [{ name: 'Demo Phone X', price: 450000, stock: 2 }],
      total: 1,
    });
    mocks.generate.mockResolvedValue({
      object: { reply: 'Yes.', confidence: 0.9, needsHuman: false },
      providerName: 'x',
    });
  });

  afterEach(() => vi.unstubAllEnvs());

  it.each([
    true,
    false,
  ])('guides Pay Small Small in production when merchant Oxygen availability is %s', async (available) => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('EKAETTE_CHATWOOT_CHECKOUT_ENABLED', 'true');
    mocks.oxygenMerchantAvailable.mockResolvedValueOnce(available);

    await generateChatAutoReply({
      merchantId: MERCHANT,
      conversationId: 7,
      question: 'Do you offer Pay Small Small? How does it work?',
      history: [{ role: 'user', content: 'hi' }],
    });

    const system = mocks.generate.mock.calls[0][0].system;
    expect(system.includes('Continue with Pay Small Small')).toBe(available);
  });
});
