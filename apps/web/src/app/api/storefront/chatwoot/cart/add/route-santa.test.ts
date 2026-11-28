import type * as NextServer from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  after: vi.fn(),
  notice: vi.fn(),
  body: vi.fn(),
  commit: vi.fn(),
  context: vi.fn(),
  quota: vi.fn(),
  santa: vi.fn(),
  verify: vi.fn(),
}));
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof NextServer>()),
  after: mocks.after,
}));
vi.mock('@/lib/chatwoot/santa-price-notice', () => ({
  tellShopperSantaPriceWasNotApplied: mocks.notice,
}));
vi.mock('@/lib/cart/request-context', () => ({
  readCartJsonBody: mocks.body,
}));
vi.mock('@/lib/cart/request-quota', () => ({ checkCartQuota: mocks.quota }));
vi.mock('@/lib/chatwoot/cart-context', () => ({
  loadChatwootCartContext: mocks.context,
}));
vi.mock('@/lib/chatwoot/commerce-context', () => ({
  ChatwootCommerceContextError: class extends Error {},
  verifyChatwootSessionCapability: mocks.verify,
}));
vi.mock('@/lib/chatwoot/commit-cart-add', () => ({
  commitChatwootCartAdd: mocks.commit,
}));
vi.mock('@/lib/chatwoot/santa-cart-offer', () => ({
  findSantaCartOffer: mocks.santa,
}));
vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: vi.fn(async () => ({ valid: true })),
}));

import { POST } from './route';
import {
  binding,
  body,
  merchantId,
  request,
  state,
} from './route.test-support';

const offer = { productId: 'p-1', grantedPrice: 98000 };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.body.mockResolvedValue({ ok: true, body });
  mocks.context.mockResolvedValue({
    ok: true,
    binding,
    principal: { principalId: 'buyer-1' },
    state,
  });
  mocks.verify.mockResolvedValue({ conversationId: 905 });
  mocks.quota.mockResolvedValue({ allowed: true });
  mocks.santa.mockResolvedValue(offer);
  mocks.commit.mockResolvedValue(new Response(null, { status: 200 }));
});

describe('Chatwoot cart add route and Santa', () => {
  it('looks up the offer for the verified store, chat and product', async () => {
    await POST(request());

    expect(mocks.santa).toHaveBeenCalledWith({
      merchantId,
      conversationId: 905,
      productSlug: 'phone-13',
    });
    expect(mocks.commit.mock.calls[0][0].santaOffer).toBe(offer);
  });

  it('tells the shopper, after replying, when the price was not applied', async () => {
    mocks.commit.mockImplementation(async ({ onSantaPriceNotApplied }) => {
      onSantaPriceNotApplied('unchecked');
      return new Response(null, { status: 200 });
    });

    await POST(request());

    expect(mocks.after).toHaveBeenCalledOnce();
    expect(mocks.notice).not.toHaveBeenCalled();
    await mocks.after.mock.calls[0][0]();
    expect(mocks.notice).toHaveBeenCalledWith({
      merchantId,
      conversationId: 905,
      reason: 'unchecked',
    });
  });

  it('reads no chat messages for a session that fails verification', async () => {
    mocks.verify.mockResolvedValue({ conversationId: 906 });

    const response = await POST(request());

    expect(response.status).toBe(403);
    expect(mocks.santa).not.toHaveBeenCalled();
  });

  it('reads no chat messages once the cart quota is used up', async () => {
    mocks.quota.mockResolvedValue({ allowed: false });

    const response = await POST(request());

    expect(response.status).toBe(429);
    expect(mocks.santa).not.toHaveBeenCalled();
  });
});
