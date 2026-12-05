import { SANTA_WISH_OFFER_MEDIA_TYPE } from '@baci/shared/lib/santa-wish-offer';
import { describe, expect, it, jest } from '@jest/globals';
import { SANTA_MERCHANT_SLUG_HEADER } from '@/components/chat/constants';
import {
  readChatResponseText,
  readSantaWishResponse,
} from '@/components/chat/read-chat-response';

describe('readChatResponseText', () => {
  it('returns response.text for mobile-safe plain text handling', async () => {
    const text = jest
      .fn<() => Promise<string>>()
      .mockResolvedValue('Hello from fallback');

    const result = await readChatResponseText({
      text,
    });

    expect(result).toBe('Hello from fallback');
    expect(text).toHaveBeenCalledTimes(1);
  });
});

describe('readSantaWishResponse', () => {
  const merchantSlug = 'ogabassey';
  const headers = {
    'Content-Type': `${SANTA_WISH_OFFER_MEDIA_TYPE}; charset=utf-8`,
    [SANTA_MERCHANT_SLUG_HEADER]: merchantSlug,
  };
  const offer = {
    productId: 'santa-test-product',
    slug: 'test-phone',
    name: 'Test phone',
    catalogPrice: 100_000,
    grantedPrice: 98_000,
    currency: 'NGN',
    expiresAt: '2026-12-25T12:00:00Z',
  };
  const body = JSON.stringify({
    reply: '  Santa found a deal!  ',
    offers: [offer],
  });

  it('returns a verified storefront offer from the structured reply', async () => {
    const response = new Response(body, { headers });

    await expect(
      readSantaWishResponse(response, merchantSlug)
    ).resolves.toEqual({
      merchantSlug,
      text: 'Santa found a deal!',
      offers: [offer],
    });
  });

  it.each([
    { field: 'Content-Type', value: undefined },
    { field: 'Content-Type', value: 'application/json' },
    { field: SANTA_MERCHANT_SLUG_HEADER, value: undefined },
    { field: SANTA_MERCHANT_SLUG_HEADER, value: 'another-store' },
  ])('skips parsing when $field is $value', async ({ field, value }) => {
    const responseHeaders = new Headers(headers);
    if (value === undefined) responseHeaders.delete(field);
    else responseHeaders.set(field, value);
    const response = new Response(body, { headers: responseHeaders });
    const json = jest.spyOn(response, 'json');

    await expect(
      readSantaWishResponse(response, merchantSlug)
    ).resolves.toMatchObject({
      text: 'Santa couldn’t confirm an offer. Please try your wish again.',
      offers: [],
    });
    expect(json).not.toHaveBeenCalled();
  });

  it('rejects malformed JSON from the matching storefront', async () => {
    const response = new Response('{', { headers });

    await expect(
      readSantaWishResponse(response, merchantSlug)
    ).rejects.toMatchObject({ name: 'SyntaxError' });
  });

  it('rejects JSON with an invalid offer even when the headers match', async () => {
    const invalid = JSON.stringify({
      reply: 'Santa found a deal!',
      offers: [{ ...offer, grantedPrice: -1 }],
    });

    await expect(
      readSantaWishResponse(new Response(invalid, { headers }), merchantSlug)
    ).rejects.toThrow('Invalid Santa offer reply');
  });
});
