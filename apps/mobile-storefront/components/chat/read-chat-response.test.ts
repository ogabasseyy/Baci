import { SANTA_WISH_OFFER_MEDIA_TYPE } from '@baci/shared/lib/santa-wish-offer';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import { SANTA_MERCHANT_SLUG_HEADER } from '@/components/chat/constants';
import {
  readChatResponseText,
  readSantaWishResponse,
} from '@/components/chat/read-chat-response';
import { logger } from '@/lib/logger';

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

  it('cancels a declared oversized response without reading any bytes', async () => {
    const reader = {
      read: jest.fn<() => Promise<ReadableStreamReadResult<Uint8Array>>>(),
      cancel: jest.fn<() => Promise<void>>().mockResolvedValue(undefined),
      releaseLock: jest.fn(),
    };
    const text = jest.fn<() => Promise<string>>();
    const headers = new Headers({ 'Content-Length': '256001' });
    await expect(
      readChatResponseText({ headers, body: { getReader: () => reader }, text })
    ).resolves.toBeNull();
    expect(reader.cancel).toHaveBeenCalledTimes(1);
    expect(reader.releaseLock).toHaveBeenCalledTimes(1);
    expect(reader.read).not.toHaveBeenCalled();
    expect(text).not.toHaveBeenCalled();
  });

  it('caps streamed bytes and releases the lock even when cancellation rejects', async () => {
    const reader = {
      read: jest
        .fn<() => Promise<ReadableStreamReadResult<Uint8Array>>>()
        .mockResolvedValueOnce({ done: false, value: new Uint8Array(200000) })
        .mockResolvedValueOnce({ done: false, value: new Uint8Array(56001) }),
      cancel: jest
        .fn<() => Promise<void>>()
        .mockRejectedValue(new Error('Could not cancel')),
      releaseLock: jest.fn(),
    };
    await expect(
      readChatResponseText({
        body: { getReader: () => reader },
        text: async () => '',
      })
    ).resolves.toBeNull();
    expect(reader.read).toHaveBeenCalledTimes(2);
    expect(reader.cancel).toHaveBeenCalledTimes(1);
    expect(reader.releaseLock).toHaveBeenCalledTimes(1);
  });

  it('uses the UTF-8 byte count for a plain-text fallback', async () => {
    await expect(
      readChatResponseText({ text: async () => 'é'.repeat(128000) })
    ).resolves.toHaveLength(128000);
    await expect(
      readChatResponseText({ text: async () => 'é'.repeat(128001) })
    ).resolves.toBeNull();
  });

  it('releases the reader if a read fails', async () => {
    const reader = {
      read: jest
        .fn<() => Promise<ReadableStreamReadResult<Uint8Array>>>()
        .mockRejectedValue(new Error('Connection closed')),
      cancel: jest.fn<() => Promise<void>>(),
      releaseLock: jest.fn(),
    };
    await expect(
      readChatResponseText({
        body: { getReader: () => reader },
        text: async () => '',
      })
    ).rejects.toThrow('Connection closed');
    expect(reader.releaseLock).toHaveBeenCalledTimes(1);
  });
});

describe('readSantaWishResponse', () => {
  const merchantSlug = 'ogabassey';
  const headers = {
    'Content-Type': `${SANTA_WISH_OFFER_MEDIA_TYPE}; charset=utf-8`,
    [SANTA_MERCHANT_SLUG_HEADER]: merchantSlug,
  };
  const offer = {
    santaOfferId: '99999999-9999-4999-8999-999999999999',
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
      rejected: false,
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
    const response = new Response(body, { headers });
    if (value === undefined) response.headers.delete(field);
    else response.headers.set(field, value);
    expect(response.headers.get(field)).toBe(value ?? null);
    const text = jest.spyOn(response, 'text');

    await expect(
      readSantaWishResponse(response, merchantSlug)
    ).resolves.toMatchObject({
      text: 'Santa couldn’t confirm an offer. Please try your wish again.',
      rejected: true,
      offers: [],
    });
    expect(response.bodyUsed).toBe(false);
    expect(text).not.toHaveBeenCalled();
  });

  let warnSpy: ReturnType<typeof jest.spyOn>;

  beforeEach(() => {
    warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    warnSpy.mockRestore();
  });

  it('falls back and logs a warning before parsing when a verified reply exceeds the byte limit', async () => {
    const response = new Response('x'.repeat(256_001), { headers });

    await expect(
      readSantaWishResponse(response, merchantSlug)
    ).resolves.toEqual({
      merchantSlug,
      text: 'Santa couldn’t confirm an offer. Please try your wish again.',
      rejected: true,
      offers: [],
    });
    expect(warnSpy).toHaveBeenCalledWith(
      'ChatWidget',
      'Santa offer reply rejected',
      { merchantSlug, reason: 'body_size_limit' }
    );
  });

  it.each([
    undefined,
    'bad-id',
  ])('hides a quote without a valid server grant (%s)', async (santaOfferId) => {
    const legacy = JSON.stringify({
      reply: 'Your phone costs ₦98,000',
      offers: [{ ...offer, santaOfferId }],
    });
    await expect(
      readSantaWishResponse(new Response(legacy, { headers }), merchantSlug)
    ).resolves.toMatchObject({
      text: 'Santa couldn’t confirm an offer. Please try your wish again.',
      rejected: true,
      offers: [],
    });
  });

  it('falls back and logs a warning for malformed JSON from the matching storefront', async () => {
    const response = new Response('{', { headers });

    await expect(
      readSantaWishResponse(response, merchantSlug)
    ).resolves.toEqual({
      merchantSlug,
      text: 'Santa couldn’t confirm an offer. Please try your wish again.',
      rejected: true,
      offers: [],
    });
    expect(warnSpy).toHaveBeenCalledWith(
      'ChatWidget',
      'Santa offer reply rejected',
      { merchantSlug, reason: 'invalid_json' }
    );
  });

  it('falls back and logs a warning for JSON with an invalid offer even when the headers match', async () => {
    const invalid = JSON.stringify({
      reply: 'Santa found a deal!',
      offers: [{ ...offer, grantedPrice: -1 }],
    });

    await expect(
      readSantaWishResponse(new Response(invalid, { headers }), merchantSlug)
    ).resolves.toEqual({
      merchantSlug,
      text: 'Santa couldn’t confirm an offer. Please try your wish again.',
      rejected: true,
      offers: [],
    });
    expect(warnSpy).toHaveBeenCalledWith(
      'ChatWidget',
      'Santa offer reply rejected',
      { merchantSlug, reason: 'invalid_schema' }
    );
  });
});
