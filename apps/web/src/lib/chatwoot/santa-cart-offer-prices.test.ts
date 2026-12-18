import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  tenant: vi.fn(),
  binding: vi.fn(),
  conversation: vi.fn(),
  get: vi.fn(),
  terms: vi.fn(),
  productId: vi.fn(),
}));
vi.mock('./find-product-id-by-slug', () => ({
  findProductIdBySlug: mocks.productId,
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/agentic/agentic-chat-tenant', () => ({
  resolveAgenticChatTenant: mocks.tenant,
}));
vi.mock('@/ai/chat-santa-offers', () => ({
  loadSantaProductTerms: mocks.terms,
}));
vi.mock('./chat-auto-reply-config', () => ({
  getChatAutoReplyBinding: mocks.binding,
}));
vi.mock('./merchant-inbox-client', () => ({
  getMerchantInboxConversation: mocks.conversation,
  providerGet: mocks.get,
}));

import { findSantaCartOffer } from './santa-cart-offer';
import {
  input,
  NOW,
  offer,
  offering,
  row,
  tenant,
  terms,
} from './santa-cart-offer.test-support';

const rows = (...payload: unknown[]) =>
  mocks.get.mockResolvedValue({ ok: true, body: { payload } });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('EKAETTE_CHATWOOT_SANTA_ENABLED', 'true');
  mocks.tenant.mockResolvedValue(tenant);
  mocks.binding.mockReturnValue({ inboxId: 1 });
  mocks.conversation.mockResolvedValue({ ok: true });
  mocks.terms.mockResolvedValue(terms);
  mocks.productId.mockResolvedValue('p-1');
  rows(row());
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe('findSantaCartOffer price choice', () => {
  it('falls back to the next price when the best one no longer holds', async () => {
    rows(offering(97000, 11), offering(99000, 12));

    expect(await findSantaCartOffer(input)).toMatchObject({
      grantedPrice: 99000,
    });
  });

  it('checks every unexpired price, not only the cheapest few', async () => {
    rows(
      ...[90000, 91000, 92000, 93000, 98500].map((price, index) =>
        offering(price, 20 + index)
      )
    );

    expect(await findSantaCartOffer(input)).toMatchObject({
      grantedPrice: 98500,
    });
    expect(mocks.terms).toHaveBeenCalledTimes(1);
  });

  it('charges the best price shown, even when a later offer is worse', async () => {
    rows(
      {
        ...offering(99000, 11),
        created_at: NOW.getTime() / 1000 - 10,
      },
      row({ id: 9, created_at: NOW.getTime() / 1000 - 500 })
    );

    expect(await findSantaCartOffer(input)).toMatchObject({
      grantedPrice: 98000,
    });
  });

  it('judges no price while part of the chat is unread', async () => {
    const page = Array.from({ length: 20 }, (_, index) =>
      offering(99000, 100 + index)
    );
    mocks.get
      .mockResolvedValueOnce({ ok: true, body: { payload: page } })
      .mockResolvedValueOnce({ ok: false, status: 502 });

    expect(await findSantaCartOffer(input)).toBe('unchecked');
    expect(mocks.terms).not.toHaveBeenCalled();
  });

  it.each([
    ['today’s limit refuses it', { ...terms, maxDiscountPercentage: 1 }],
    ['the product can take no price', null],
    ['the name now belongs to another product', { ...terms, productId: 'p-2' }],
  ])('reports an offer that no longer holds when %s', async (_name, today) => {
    mocks.terms.mockResolvedValue(today);
    expect(await findSantaCartOffer(input)).toBe('no_longer_holds');
  });

  it('never reads a price shown in another currency as this one', async () => {
    rows(
      row({
        content_attributes: {
          baci_santa_offers: [{ ...offer, currency: 'USD' }],
        },
      })
    );

    expect(await findSantaCartOffer(input)).toBe('no_longer_holds');
    expect(mocks.terms).not.toHaveBeenCalled();
  });

  it('owes nothing when the price already fell to the offer', async () => {
    mocks.terms.mockResolvedValue({ ...terms, catalogPrice: 98000 });
    expect(await findSantaCartOffer(input)).toBeNull();
  });
});
