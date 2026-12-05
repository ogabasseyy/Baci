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
    const result = await response.json();
    expect(result.offers).toEqual([
      { ...verifiedOffer, expiresAt: '2026-12-25T23:00:00.000Z' },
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

  it('keeps older clients on their storefront without an unchecked price or action', async () => {
    const response = await POST(wishRequest('text/plain'));

    expect(response.headers.get('content-type')).toBe(
      'text/plain; charset=utf-8'
    );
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
