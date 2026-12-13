import { afterEach, vi } from 'vitest';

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
  import('@/lib/ekaette-shopping/try-chatwoot-phone-shopping'),
  async (original) => ({
    ...(await original()),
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

export const deadlineFixture = { mock, merchantId, generateChatAutoReply };
