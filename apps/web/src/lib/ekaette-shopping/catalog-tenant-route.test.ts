import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { generateChatAutoReply } from '@/ai/chat-auto-reply';
import { POST } from '@/app/api/chat/route';

type EnvironmentModule = typeof import('@/env');
type ProviderModule = typeof import('@/ai/provider');
const m = vi.hoisted(() => ({
  shop: vi.fn(),
  inbox: vi.fn(),
  store: vi.fn(),
  find: vi.fn(),
  privileged: vi.fn(),
}));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('@/env', async (original) => ({
  ...(await original<EnvironmentModule>()),
  getAiChatProvider: () => 'auto',
}));
vi.mock('@/ai/provider', async (original) => ({
  ...(await original<ProviderModule>()),
  checkRateLimit: () => ({ allowed: true }),
}));
vi.mock('@/lib/agentic/agentic-chat-tenant', () => ({
  resolveAgenticChatTenant: m.privileged,
}));
vi.mock('@/lib/storefront-merchant', () => ({
  resolveStorefrontMerchantFromRequest: m.store,
}));
vi.mock('@/lib/supabase/anon', () => ({
  createAnonClient: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: m.find }) }) }),
  }),
}));
vi.mock('@/app/api/chat/ogabassey-phone-response', () => ({
  tryOgabasseyPhoneResponse: m.shop,
}));
vi.mock('./try-chatwoot-phone-shopping', () => ({
  tryChatwootPhoneShopping: m.inbox,
}));
const merchant = {
  id: '11111111-1111-4111-8111-111111111111',
  slug: 'store-b',
  business_name: 'Shop B',
  is_published: true,
  payout_currency: 'GHS',
};
const bound = {
  merchantId: merchant.id,
  merchantSlug: merchant.slug,
  currencyCode: 'GHS',
  agenticCheckoutEnabled: false,
  priceNegotiationEnabled: false,
};
beforeEach(() => {
  vi.stubEnv('EKAETTE_DEVICE_MERCHANT_IDS', merchant.id);
  m.store.mockResolvedValue({ success: true, merchant });
  m.privileged.mockResolvedValue(null);
  m.shop.mockImplementation(async () => new Response('Shop B'));
  m.find.mockResolvedValue({ data: merchant, error: null });
  m.inbox.mockResolvedValue({
    ok: true,
    reply: { reply: 'Shop B', confidence: 1, needsHuman: false },
  });
});
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});
const web = (hint = 'store-b') =>
  POST(
    new Request('https://store-b.example/api/chat', {
      method: 'POST',
      headers: {
        host: 'store-b.example',
        'content-type': 'application/json',
        'x-baci-storefront-slug': hint,
      },
      body: JSON.stringify({
        messages: [{ role: 'user', content: 'Compare the iPhone 12 and 13' }],
      }),
    })
  );
const chat = (merchantId = merchant.id) =>
  generateChatAutoReply({
    merchantId,
    conversationId: 38,
    question: 'Compare the iPhone 12 and 13',
    history: [],
  });
it('reaches the secondary public connector without authorizing any commerce tools', async () => {
  const res = await web();
  expect(await res.text()).toBe('Shop B');
  expect(m.shop.mock.calls[0][2]).toMatchObject(bound);
  expect(res.headers.get('x-baci-santa-merchant-slug')).toBe('store-b');
  m.shop.mockResolvedValue(null);
  expect((await web()).status).toBe(503);
});
it('blocks a spoofed host hint and unpublished storefront before the model', async () => {
  expect((await web('ogabassey')).status).toBe(503);
  m.store.mockResolvedValue({
    success: true,
    merchant: { ...merchant, is_published: false },
  });
  expect((await web()).status).toBe(503);
  expect(m.shop).not.toHaveBeenCalled();
});
it('maps the authenticated inbox to the same read-only tenant independently of the configured checkout store', async () => {
  m.privileged.mockResolvedValue({
    merchantId: 'some-other-id',
    merchantSlug: 'ogabassey',
  });
  expect(await chat()).toMatchObject({ ok: true });
  expect(m.inbox).toHaveBeenCalledWith(
    expect.objectContaining({
      tenant: expect.objectContaining(bound),
      viewOnly: true,
      checkoutEnabled: false,
      conversationId: 38,
    })
  );
  expect(await chat('unlisted')).toEqual({ ok: false, reason: 'unavailable' });
  expect(m.inbox).toHaveBeenCalledTimes(1);
});
it('refuses an unexpected inbox record', async () => {
  m.find.mockResolvedValue({ data: { ...merchant, id: 'other' } });
  expect(await chat()).toEqual({ ok: false, reason: 'unavailable' });
  expect(m.inbox).not.toHaveBeenCalled();
});
