import './route.test-support';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { verifySantaAnswer } from '@/ai/chat-santa-offers';
import { POST } from './route';
import {
  makeRequest,
  respondByModel,
  wishOpeningTime,
} from './route.test-support';
import { logSantaInteraction } from './santa-analytics';

vi.mock('@/ai/chat-santa-offers', () => ({
  SANTA_NO_DEAL_REPLY: 'Ask Santa about another device.',
  verifySantaAnswer: vi.fn(),
}));

const shoppingReply = vi.hoisted(() => vi.fn());
vi.mock('../ogabassey-phone-response', () => ({
  tryOgabasseyPhoneResponse: shoppingReply,
}));
vi.mock('../ogabassey-model-providers', () => ({
  getOgabasseyPreferredProviders: () => [],
  OGABASSEY_MODEL_PROVIDER_OPTIONS: {},
}));

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/agentic/scoped-supabase', () => ({
  createAgenticScopedSupabaseClient: () => ({ rpc }),
}));
const santaOfferId = 'a87f3602-64f2-4840-8977-b0ca004c21b5';
const expiresAt = '2026-12-25T23:00:00.123Z';

const verifiedOffer = {
  productId: 'f67ae632-7eb7-4b68-b7ee-5a3e19f4b94c',
  slug: 'test-phone',
  name: 'Test Phone',
  catalogPrice: 100000,
  grantedPrice: 98000,
  currency: 'NGN',
};
const mediaType = 'application/vnd.baci.santa-offer+json';
const rawQuote =
  'The price is ₦95,000!\nACTION: ADD_TO_CART | Test Phone | 98000';

function wishRequest(accept = mediaType) {
  const request = makeRequest({
    messages: [{ role: 'user', content: 'Can Santa give me a phone offer?' }],
  });
  request.headers.set('Accept', accept);
  return request;
}

describe('Santa verified offer replies', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    rpc.mockResolvedValue({
      data: [{ productId: verifiedOffer.productId, santaOfferId, expiresAt }],
      error: null,
    });
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(wishOpeningTime);
    respondByModel({ 'mock-active-model': rawQuote });
    vi.mocked(verifySantaAnswer).mockResolvedValue({
      reply: 'The price is ₦95,000!',
      offers: [{ ...verifiedOffer, grantedPrice: 99000 }, verifiedOffer],
      dropped: false,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('uses the shared verifier and quotes one canonical price for the product', async () => {
    const response = await POST(wishRequest());

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain(mediaType);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('vary')).toBe('Accept');
    expect(verifySantaAnswer).toHaveBeenCalledWith(
      expect.objectContaining({
        text: rawQuote,
        currency: 'NGN',
        merchantId: 'merchant-1',
        priceNegotiationEnabled: true,
      })
    );
    expect(rpc).toHaveBeenCalledExactlyOnceWith('issue_santa_wish_offers', {
      p_offers: [
        {
          productId: verifiedOffer.productId,
          currency: 'NGN',
          catalogUnitPriceMinor: 10000000,
          grantedUnitPriceMinor: 9800000,
        },
      ],
    });
    const result = await response.json();
    expect(result.offers).toEqual([
      { ...verifiedOffer, santaOfferId, expiresAt },
    ]);
    expect(result.reply).toContain('98,000');
    expect(result.reply).not.toMatch(/95,000|99,000|ACTION/);
    expect(logSantaInteraction).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        response: result.reply,
        verifiedOffer: expect.objectContaining(verifiedOffer),
      })
    );
  });

  it('routes an Ogabassey device wish through grant verification even when phone shopping can answer', async () => {
    const { resolveAgenticChatTenant } = await import(
      '@/lib/agentic/agentic-chat-tenant'
    );
    const req = wishRequest(`${mediaType};q=0.9, text/plain`);
    const tenant = await resolveAgenticChatTenant(req);
    if (!tenant) throw new Error('Missing test merchant');
    vi.mocked(resolveAgenticChatTenant).mockResolvedValueOnce({
      ...tenant,
      merchantSlug: 'ogabassey',
    });
    shoppingReply.mockResolvedValueOnce(new Response('Catalog price only'));
    const response = await POST(req);
    expect(shoppingReply).not.toHaveBeenCalled();
    expect(response.headers.get('content-type')).toBe(mediaType);
    expect(response.headers.get('x-baci-santa-merchant-slug')).toBe(
      'ogabassey'
    );
    expect((await response.json()).offers).toEqual([
      { ...verifiedOffer, santaOfferId, expiresAt },
    ]);
    expect(logSantaInteraction).toHaveBeenCalledTimes(1);
  });

  it('accepts media parameters and respects an explicit opt-out', async () => {
    const response = await POST(wishRequest(`${mediaType};q=0.9`));
    expect((await response.json()).offers[0].santaOfferId).toBe(santaOfferId);
    const legacy = await POST(wishRequest(`${mediaType};q=0, text/plain`));
    expect(legacy.headers.get('content-type')).toContain('text/plain');
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('keeps older clients on their storefront without an unchecked price or action', async () => {
    const response = await POST(wishRequest('text/plain'));

    expect(response.headers.get('content-type')).toBe(
      'text/plain; charset=utf-8'
    );
    expect(rpc).not.toHaveBeenCalled();
    const reply = await response.text();
    expect(response.headers.get('x-baci-santa-merchant-slug')).toBe(
      'demo-store'
    );
    expect(reply).toBe(
      'Santa found an offer for you. Open Santa on this store’s website to see the checkout price.'
    );
    expect(reply).not.toMatch(/95,000|98,000|ACTION/);
  });

  it('avoids presenting a free-form model price without a verified offer', async () => {
    vi.mocked(verifySantaAnswer).mockResolvedValueOnce({
      reply: 'I can do ninety-five thousand naira.',
      offers: [],
      dropped: false,
    });

    const response = await POST(wishRequest());

    expect(await response.json()).toEqual({
      reply: 'Ask Santa about another device.',
      offers: [],
    });
  });

  it('keeps product choices that use numerals without quoting a price', async () => {
    const reply = 'Would you like the iPhone 13 or iPhone 14?';
    vi.mocked(verifySantaAnswer).mockResolvedValueOnce({
      reply,
      offers: [],
      dropped: false,
    });

    const response = await POST(wishRequest());

    expect(await response.json()).toEqual({ reply, offers: [] });
  });
});

it('never issues an unbacked quote if the grant is missing or mismatched', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(wishOpeningTime);
    respondByModel({ 'mock-active-model': rawQuote });
    vi.mocked(verifySantaAnswer).mockResolvedValue({
      reply: rawQuote,
      offers: [verifiedOffer],
      dropped: false,
    });
    for (const data of [
      null,
      [],
      [{ productId: santaOfferId, santaOfferId, expiresAt }],
    ]) {
      rpc.mockResolvedValueOnce({ data, error: null });
      const response = await POST(wishRequest());
      expect(response.ok).toBe(false);
      expect(await response.text()).not.toMatch(/98,000|95,000|ACTION/);
    }
  } finally {
    vi.useRealTimers();
  }
});
