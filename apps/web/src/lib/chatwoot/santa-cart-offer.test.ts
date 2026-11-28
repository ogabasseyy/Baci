import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  tenant: vi.fn(),
  binding: vi.fn(),
  conversation: vi.fn(),
  get: vi.fn(),
  verify: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/agentic/agentic-chat-tenant', () => ({
  resolveAgenticChatTenant: mocks.tenant,
}));
vi.mock('@/ai/chat-santa-offers', () => ({ verifySantaOffer: mocks.verify }));
vi.mock('./chat-auto-reply-config', () => ({
  getChatAutoReplyBinding: mocks.binding,
}));
vi.mock('./merchant-inbox-client', () => ({
  getMerchantInboxConversation: mocks.conversation,
  providerGet: mocks.get,
}));

import { findSantaCartOffer } from './santa-cart-offer';

const MERCHANT = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-12-10T12:00:00Z');
const offer = {
  productId: 'p-1',
  slug: 'demo-phone-x',
  name: 'Demo Phone X',
  catalogPrice: 100000,
  grantedPrice: 98000,
  currency: 'NGN',
};
const input = {
  merchantId: MERCHANT,
  conversationId: 7,
  productSlug: 'demo-phone-x',
  now: NOW,
};

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 10,
    message_type: 1,
    private: false,
    created_at: NOW.getTime() / 1000 - 60,
    content: 'Ho ho ho',
    content_attributes: { baci_santa_offers: [offer] },
    sender: { type: 'agent_bot' },
    ...overrides,
  };
}
const rows = (...payload: unknown[]) =>
  mocks.get.mockResolvedValue({ ok: true, body: { payload } });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('EKAETTE_CHATWOOT_SANTA_ENABLED', 'true');
  mocks.tenant.mockResolvedValue({
    merchantId: MERCHANT,
    priceNegotiationEnabled: true,
    currencyCode: 'NGN',
  });
  mocks.binding.mockReturnValue({ inboxId: 1 });
  mocks.conversation.mockResolvedValue({ ok: true });
  mocks.verify.mockResolvedValue(offer);
  rows(row());
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe('findSantaCartOffer', () => {
  it('returns the assistant’s offer after re-checking it against today’s price', async () => {
    expect(await findSantaCartOffer(input)).toEqual(offer);
    expect(mocks.get).toHaveBeenCalledWith(
      { inboxId: 1 },
      '/conversations/7/messages'
    );
    expect(mocks.verify).toHaveBeenCalledWith({
      merchantId: MERCHANT,
      priceNegotiationEnabled: true,
      currency: 'NGN',
      productName: 'Demo Phone X',
      grantedPrice: 98000,
    });
  });

  it('reads nothing for a store without the assistant', async () => {
    mocks.binding.mockReturnValue(null);
    expect(await findSantaCartOffer(input)).toBeNull();
    expect(mocks.tenant).not.toHaveBeenCalled();
  });

  it.each([
    [
      'the store cannot be resolved',
      () => mocks.tenant.mockResolvedValue(null),
    ],
    [
      'the conversation cannot be read',
      () =>
        mocks.conversation.mockResolvedValue({
          ok: false,
          code: 'unavailable',
        }),
    ],
    [
      'the messages cannot be read',
      () => mocks.get.mockResolvedValue({ ok: false, status: 502 }),
    ],
    [
      'the price cannot be re-checked',
      () => mocks.verify.mockRejectedValue(new Error('catalog down')),
    ],
  ])('reports unchecked when %s', async (_name, arrange) => {
    arrange();
    const errors = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);

    expect(await findSantaCartOffer(input)).toBe('unchecked');
    errors.mockRestore();
  });

  it('does nothing at all when Santa is switched off', async () => {
    vi.stubEnv('EKAETTE_CHATWOOT_SANTA_ENABLED', 'false');
    expect(await findSantaCartOffer(input)).toBeNull();
    expect(mocks.tenant).not.toHaveBeenCalled();
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it('does nothing outside December', async () => {
    expect(
      await findSantaCartOffer({
        ...input,
        now: new Date('2026-11-30T12:00:00Z'),
      })
    ).toBeNull();
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it('ignores another store’s chat', async () => {
    mocks.tenant.mockResolvedValue({ merchantId: 'other' });
    expect(await findSantaCartOffer(input)).toBeNull();
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it('reads no messages from a conversation outside the store’s inbox', async () => {
    mocks.conversation.mockResolvedValue({ ok: false, code: 'not_found' });
    expect(await findSantaCartOffer(input)).toBeNull();
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it.each([
    ['a shopper’s own message', { message_type: 0 }],
    ['a staff reply', { sender: { type: 'user' } }],
    ['a private note', { private: true }],
    ['an offer older than a day', { created_at: NOW.getTime() / 1000 - 90000 }],
    [
      'an offer for another product',
      {
        content_attributes: {
          baci_santa_offers: [{ ...offer, slug: 'other' }],
        },
      },
    ],
    [
      'a malformed offer',
      {
        content_attributes: { baci_santa_offers: [{ slug: 'demo-phone-x' }] },
      },
    ],
  ])('ignores %s', async (_name, overrides) => {
    rows(row(overrides));
    expect(await findSantaCartOffer(input)).toBeNull();
    expect(mocks.verify).not.toHaveBeenCalled();
  });

  it('pages back to an offer pushed off the newest page', async () => {
    const chatter = (id: number) =>
      row({ id, message_type: 0, content_attributes: {} });
    const page = (first: number) =>
      Array.from({ length: 20 }, (_, index) => chatter(first + index));
    mocks.get
      .mockResolvedValueOnce({ ok: true, body: { payload: page(100) } })
      .mockResolvedValueOnce({ ok: true, body: { payload: [row()] } });

    expect(await findSantaCartOffer(input)).toEqual(offer);
    expect(mocks.get).toHaveBeenLastCalledWith(
      { inboxId: 1 },
      '/conversations/7/messages',
      { before: '100' }
    );
  });

  it('stops paging after a bounded number of pages', async () => {
    rows(
      ...Array.from({ length: 20 }, (_, index) =>
        row({ id: 100 + index, message_type: 0 })
      )
    );

    expect(await findSantaCartOffer(input)).toBeNull();
    expect(mocks.get).toHaveBeenCalledTimes(5);
  });

  it('falls back to the next price when the best one no longer holds', async () => {
    rows(
      row({ id: 11 }),
      row({
        id: 12,
        content_attributes: {
          baci_santa_offers: [{ ...offer, grantedPrice: 99000 }],
        },
      })
    );
    mocks.verify
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...offer, grantedPrice: 99000 });

    expect(await findSantaCartOffer(input)).toMatchObject({
      grantedPrice: 99000,
    });
  });

  it('charges the best price shown, even when a later offer is worse', async () => {
    rows(
      row({
        id: 11,
        created_at: NOW.getTime() / 1000 - 10,
        content_attributes: {
          baci_santa_offers: [{ ...offer, grantedPrice: 99000 }],
        },
      }),
      row({ id: 9, created_at: NOW.getTime() / 1000 - 500 })
    );
    expect(await findSantaCartOffer(input)).toMatchObject({
      grantedPrice: 98000,
    });
    expect(mocks.verify.mock.calls[0][0].grantedPrice).toBe(98000);
  });

  it.each([
    ['today’s check refuses it', null],
    ['the name now belongs to another product', { ...offer, productId: 'p-2' }],
  ])('reports an offer that no longer holds when %s', async (_name, verified) => {
    mocks.verify.mockResolvedValue(verified);
    expect(await findSantaCartOffer(input)).toBe('no_longer_holds');
  });

  it('owes nothing when the price already fell to the offer', async () => {
    mocks.verify.mockResolvedValue({ ...offer, catalogPrice: 98000 });
    expect(await findSantaCartOffer(input)).toBeNull();
  });

  it('never blocks the add when the lookup throws', async () => {
    const errors = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    mocks.get.mockRejectedValue(new Error('chat engine down'));
    expect(await findSantaCartOffer(input)).toBe('unchecked');
    errors.mockRestore();
  });
});
