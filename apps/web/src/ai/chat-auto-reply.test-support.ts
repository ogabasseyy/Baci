import { afterEach, beforeEach, vi } from 'vitest';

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
const input = {
  merchantId: MERCHANT,
  conversationId: 7,
  question: 'Do you have the Demo Phone X?',
  history: [{ role: 'user' as const, content: 'hi' }],
};
const reply = { reply: 'Yes.', confidence: 0.9, needsHuman: false };
const openai = { name: 'openai:gpt-6-luna', model: {} };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.preferredProviders.mockReturnValue([
    openai,
    { name: 'meta:muse-ember-1.0', model: {} },
  ]);
  mocks.rateLimit.mockReturnValue({ allowed: true, remaining: 5, resetIn: 1 });
  mocks.tenant.mockResolvedValue({
    merchantId: MERCHANT,
    merchantSlug: 'demo',
  });
  mocks.currency.mockResolvedValue({ currency: 'NGN' });
  mocks.search.mockResolvedValue({
    products: [{ name: 'Demo Phone X', price: 450000, stock: 2 }],
    total: 1,
  });
  mocks.generate.mockResolvedValue({ object: reply, providerName: 'x' });
});

afterEach(() => vi.unstubAllEnvs());

export const chatReplyFixture = {
  generateChatAutoReply,
  input,
  MERCHANT,
  mocks,
  openai,
  reply,
};

export function setupStagingChat() {
  beforeEach(() => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('NEXT_PUBLIC_OXYGEN_LOCAL_CHECKOUT', 'true');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://localhost:3440');
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    mocks.search.mockResolvedValue({
      products: [
        {
          name: 'iPhone 13 (128GB, Used)',
          slug: 'iphone-13',
          brand: 'Apple',
          price: 390500,
          stock: 2,
        },
      ],
    });
  });

  afterEach(() => vi.unstubAllGlobals());
}
