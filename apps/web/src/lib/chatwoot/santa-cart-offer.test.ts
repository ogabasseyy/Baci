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
  MERCHANT,
  NOW,
  offer,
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

describe('findSantaCartOffer', () => {
  it('honours a previously issued offer before December 25 after rechecking today’s price', async () => {
    expect(await findSantaCartOffer(input)).toEqual(offer);
    expect(mocks.get).toHaveBeenCalledWith(
      { inboxId: 1 },
      '/conversations/7/messages'
    );
    expect(mocks.terms).toHaveBeenCalledWith({
      merchantId: MERCHANT,
      priceNegotiationEnabled: true,
      currency: 'NGN',
      productId: 'p-1',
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
      () => mocks.terms.mockRejectedValue(new Error('catalog down')),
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
    ['a future-dated offer', { created_at: NOW.getTime() / 1000 + 60 }],
    [
      'an offer for another product',
      {
        content_attributes: {
          baci_santa_offers: [{ ...offer, productId: 'p-2' }],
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
    expect(mocks.terms).not.toHaveBeenCalled();
  });

  it('follows the product when its slug changed after the offer', async () => {
    rows(
      row({
        content_attributes: {
          baci_santa_offers: [{ ...offer, slug: 'old-demo-phone' }],
        },
      })
    );

    expect(await findSantaCartOffer(input)).toEqual(offer);
    expect(mocks.productId).toHaveBeenCalledWith({
      merchantId: MERCHANT,
      slug: 'demo-phone-x',
    });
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

  it.each([
    ['one row on the page', [row(), { id: 'not-a-row' }]],
    ['a whole full page', Array.from({ length: 20 }, () => ({ id: null }))],
  ])('reports unchecked when it cannot read %s', async (_name, payload) => {
    rows(...payload);

    expect(await findSantaCartOffer(input)).toBe('unchecked');
    expect(mocks.terms).not.toHaveBeenCalled();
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

  it('honours a late December offer into 1 January', async () => {
    const now = new Date('2027-01-01T00:30:00Z');
    rows(row({ created_at: Date.parse('2026-12-31T21:00:00Z') / 1000 }));

    expect(await findSantaCartOffer({ ...input, now })).toEqual(offer);
  });

  it('does not honour an offer sent after the Lagos season ended', async () => {
    const now = new Date('2027-01-01T00:30:00Z');
    rows(row({ created_at: Date.parse('2026-12-31T23:00:00Z') / 1000 }));

    expect(await findSantaCartOffer({ ...input, now })).toBeNull();
    expect(mocks.terms).not.toHaveBeenCalled();
  });

  it('preserves a valid December offer when the chat also contains a cheaper January offer', async () => {
    const now = new Date('2027-01-01T00:30:00Z');
    const decemberOffer = { ...offer, grantedPrice: 99000 };
    rows(
      row({ id: 11, created_at: Date.parse('2026-12-31T23:00:00Z') / 1000 }),
      row({
        created_at: Date.parse('2026-12-31T22:59:59Z') / 1000,
        content_attributes: { baci_santa_offers: [decemberOffer] },
      })
    );

    expect(await findSantaCartOffer({ ...input, now })).toEqual(decemberOffer);
  });

  it('honours the full 24-hour offer lifetime and no longer', async () => {
    const issued = Date.parse('2026-12-31T21:00:00Z');
    const expires = Date.parse('2027-01-01T21:00:00Z');
    rows(row({ created_at: issued / 1000 }));

    expect(
      await findSantaCartOffer({ ...input, now: new Date(expires) })
    ).toEqual(offer);
    expect(
      await findSantaCartOffer({ ...input, now: new Date(expires + 1) })
    ).toBeNull();
  });

  it('reads nothing once every December offer has expired', async () => {
    const now = new Date('2027-01-02T00:30:00Z');

    expect(await findSantaCartOffer({ ...input, now })).toBeNull();
    expect(mocks.get).not.toHaveBeenCalled();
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
