import { NextRequest } from 'next/server';
import { vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  stagingEnabled: vi.fn(() => true),
  checkCsrf: vi.fn(async () => ({ valid: true })),
  authenticate: vi.fn(async () => ({
    user: { id: 'user-1' },
    error: null,
  })),
  loadContext: vi.fn(async () => ({
    ok: true as const,
    binding: { websiteToken: 'tok' },
    state: { merchantId: 'm-1' },
    principal: { principalId: 'p-1' },
  })),
  verifyCapability: vi.fn(async () => ({ conversationId: 42 })),
  checkQuota: vi.fn(async () => ({ allowed: true })),
  generate: vi.fn(),
}));

vi.mock('@/config/oxygen-storefront-staging', () => ({
  isOxygenStorefrontStagingEnabled: mocks.stagingEnabled,
}));
vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: mocks.checkCsrf,
}));
vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: mocks.authenticate,
}));
vi.mock('@/lib/chatwoot/cart-context', () => ({
  loadChatwootCartContext: mocks.loadContext,
}));
vi.mock('@/lib/chatwoot/commerce-context', () => ({
  verifyChatwootSessionCapability: mocks.verifyCapability,
}));
vi.mock('@/lib/cart/request-quota', () => ({
  checkCartQuota: mocks.checkQuota,
}));
vi.mock('@/app/api/chat/ogabassey-model-providers', () => ({
  getOgabasseyPreferredProviders: () => [{ name: 'openai:gpt-6-sol' }],
  OGABASSEY_MODEL_PROVIDER_OPTIONS: { openai: {} },
  buildOgabasseyOpenAIProviderOptions: () => ({}),
}));
vi.mock('@/ai/generate-object-with-chain', () => ({
  generateObjectWithChain: mocks.generate,
}));

import { POST } from './route';

function makeRequest(body: Record<string, unknown>) {
  return new NextRequest(
    'https://localhost/api/storefront/chatwoot/checkout-turn?merchantSlug=savings-synthetic',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }
  );
}

export const checkoutFixture = { mocks, POST, makeRequest };
