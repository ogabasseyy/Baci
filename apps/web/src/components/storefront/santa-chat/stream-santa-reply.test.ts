import {
  SANTA_WISH_OFFER_MEDIA_TYPE,
  type SantaWishOffer,
} from '@baci/shared/lib/santa-wish-offer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SANTA_MERCHANT_SLUG_HEADER } from '@/lib/agentic/santa-merchant-slug-header';
import {
  type SantaDialogMessage,
  streamSantaReply,
} from './stream-santa-reply';

function makeStreamingResponse(
  content: string,
  merchantSlug?: string
): Response {
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(content));
        controller.close();
      },
    }),
    {
      headers: merchantSlug
        ? { [SANTA_MERCHANT_SLUG_HEADER]: merchantSlug }
        : undefined,
      status: 200,
    }
  );
}

function makeStructuredResponse(
  reply: string,
  merchantSlug?: string,
  offers: SantaWishOffer[] = []
): Response {
  return Response.json(
    { reply, offers },
    {
      headers: {
        'Content-Type': SANTA_WISH_OFFER_MEDIA_TYPE,
        ...(merchantSlug ? { [SANTA_MERCHANT_SLUG_HEADER]: merchantSlug } : {}),
      },
    }
  );
}

function freshOffer(): SantaWishOffer {
  return {
    santaOfferId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    productId: '11111111-1111-4111-8111-111111111111',
    slug: 'phone',
    name: 'Phone',
    catalogPrice: 450_000,
    grantedPrice: 445_000,
    currency: 'NGN',
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  };
}

const wishUnavailableNotice =
  'Santa is not taking wishes right now. You can still ask us a question.';

function makeOptions(
  overrides: Partial<Parameters<typeof streamSantaReply>[0]> = {}
) {
  const messages: SantaDialogMessage[] = [];
  const setMessages = vi.fn(
    (
      update:
        | SantaDialogMessage[]
        | ((prev: SantaDialogMessage[]) => SantaDialogMessage[])
    ) => {
      const next = typeof update === 'function' ? update(messages) : update;
      messages.splice(0, messages.length, ...next);
    }
  );
  return {
    messages,
    options: {
      updatedMessages: [
        { id: 'user-1', role: 'user', content: 'Hello' } as const,
      ],
      abortControllerRef: { current: null as AbortController | null },
      setMessages,
      onCartAction: vi.fn(async () => {}),
      onMerchantSlug: vi.fn(),
      ...overrides,
    },
  };
}

describe('streamSantaReply', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders a structured chat-only reply', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => makeStructuredResponse('Ho ho ho!', 'winter-store'))
    );
    const { messages, options } = makeOptions();

    await streamSantaReply(options);

    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      role: 'assistant',
      content: 'Ho ho ho!',
    });
    expect(options.onMerchantSlug).toHaveBeenCalledWith('winter-store');
  });

  it('sends text and roles without image metadata to Santa', async () => {
    const fetchMock = vi.fn(async () => makeStructuredResponse('Ho ho ho!'));
    vi.stubGlobal('fetch', fetchMock);
    const { options } = makeOptions({
      updatedMessages: [
        {
          id: 'user-1',
          role: 'user',
          content: 'Hello',
          imageUrl: 'https://example.test/santa-image.jpg',
        },
      ],
    });

    await streamSantaReply(options);

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/chat/santa',
      expect.objectContaining({
        body: JSON.stringify({
          messages: [{ role: 'user', content: 'Hello' }],
        }),
      })
    );
  });

  it('sends the expected storefront slug when one is known', async () => {
    const fetchMock = vi.fn(async () =>
      makeStructuredResponse('Ho!', 'winter-store')
    );
    vi.stubGlobal('fetch', fetchMock);
    const { options } = makeOptions({ expectedMerchantSlug: 'winter-store' });

    await streamSantaReply(options);

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/chat/santa',
      expect.objectContaining({
        headers: expect.objectContaining({
          'x-baci-storefront-slug': 'winter-store',
        }),
      })
    );
  });

  it('dispatches a structured offer exactly once for the attested merchant', async () => {
    const offer = freshOffer();
    const fetchMock = vi.fn(async () =>
      makeStructuredResponse(
        'Santa’s price for Phone is ₦445,000.',
        'winter-store',
        [offer, offer]
      )
    );
    vi.stubGlobal('fetch', fetchMock);
    const { messages, options } = makeOptions();

    await streamSantaReply(options);

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/chat/santa',
      expect.objectContaining({
        headers: expect.objectContaining({
          Accept: SANTA_WISH_OFFER_MEDIA_TYPE,
        }),
      })
    );
    expect(options.onCartAction).toHaveBeenCalledExactlyOnceWith(
      offer,
      'winter-store'
    );
    expect(messages[0]?.content).toBe('Santa’s price for Phone is ₦445,000.');
  });

  it('suppresses structured offers issued without a server grant', async () => {
    const offer = { ...freshOffer(), santaOfferId: undefined };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        makeStructuredResponse('Phone for ₦445,000.', 'winter-store', [offer])
      )
    );
    const { messages, options } = makeOptions();
    await streamSantaReply(options);
    expect(options.onCartAction).not.toHaveBeenCalled();
    expect(messages[0]?.content).toContain('couldn’t verify an offer');
  });

  it('hides a legacy quote without dispatching an unverified directive', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        makeStreamingResponse(
          'I can give you Phone for ₦450,000.\nACTION:ADD_TO_CART|PRODUCT:Phone|PRICE:450000',
          'winter-store'
        )
      )
    );
    const { messages, options } = makeOptions();

    await streamSantaReply(options);

    expect(options.onCartAction).not.toHaveBeenCalled();
    expect(messages[0]?.content).toBe(
      'Santa couldn’t verify an offer just now. Please try again in a moment.'
    );
  });

  it.each([
    undefined,
    'other-store',
  ])('refuses a structured offer with an unauthorized tenant (%s)', async (replyTenant) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        makeStructuredResponse(
          'Santa’s price for Phone is ₦445,000.',
          replyTenant,
          [freshOffer()]
        )
      )
    );
    const { messages, options } = makeOptions({
      expectedMerchantSlug: 'winter-store',
    });

    await expect(streamSantaReply(options)).rejects.toThrow();

    expect(messages).toHaveLength(0);
    expect(options.onMerchantSlug).not.toHaveBeenCalled();
    expect(options.onCartAction).not.toHaveBeenCalled();
  });

  it('shows the server opening notice when a stale client submits a wish', async () => {
    const openingNotice =
      'Santa starts taking wishes on December 25. You can still ask us a question.';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json(
          { code: 'SANTA_WISHES_NOT_OPEN', message: openingNotice },
          { status: 409 }
        )
      )
    );
    const { messages, options } = makeOptions();

    await streamSantaReply(options);

    expect(messages[0]).toMatchObject({
      role: 'assistant',
      content: openingNotice,
    });
    expect(options.onCartAction).not.toHaveBeenCalled();
  });

  it.each([
    [
      '200 characters after trimming',
      { message: ` ${'x'.repeat(200)} ` },
      'x'.repeat(200),
    ],
    ['201 characters', { message: 'x'.repeat(201) }, wishUnavailableNotice],
    ['no message', {}, wishUnavailableNotice],
    ['a non-text message', { message: 42 }, wishUnavailableNotice],
  ])('handles a wish notice with %s', async (_case, payload, expected) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json(
          { code: 'SANTA_WISHES_NOT_OPEN', ...payload },
          { status: 409 }
        )
      )
    );
    const { messages, options } = makeOptions();

    await streamSantaReply(options);

    expect(messages[0]?.content).toBe(expected);
    expect(options.onCartAction).not.toHaveBeenCalled();
  });

  it.each([
    ['an unrelated conflict', { code: 'ANOTHER_ERROR', message: 'Conflict' }],
    ['an untyped conflict', { message: 'Conflict' }],
  ])('keeps the usual error handling for %s', async (_name, payload) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json(payload, { status: 409 }))
    );
    const { messages, options } = makeOptions();

    await expect(streamSantaReply(options)).rejects.toThrow(
      'Failed to get response from Santa'
    );
    expect(messages).toHaveLength(0);
    expect(options.onCartAction).not.toHaveBeenCalled();
  });

  it.each([
    [429, 'Santa’s workshop is busy. Please try again in a moment.'],
    [
      503,
      'Santa chat is unavailable right now. You can still ask a question on the campaign page.',
    ],
    [500, 'Failed to get response from Santa'],
  ])('uses safe customer copy and dispatches no cart actions for status %s', async (status, expected) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({ message: 'Internal provider error' }, { status })
      )
    );
    const { options } = makeOptions();

    await expect(streamSantaReply(options)).rejects.toThrow(expected);
    expect(options.setMessages).not.toHaveBeenCalled();
    expect(options.onCartAction).not.toHaveBeenCalled();
    expect(options.onMerchantSlug).not.toHaveBeenCalled();
  });

  it.each([
    [
      'truncated JSON',
      () =>
        new Response('{invalid json', {
          status: 200,
          headers: {
            'Content-Type': `${SANTA_WISH_OFFER_MEDIA_TYPE}; charset=utf-8`,
            'x-baci-storefront-slug': 'winter-store',
          },
        }),
    ],
    [
      'schema-invalid JSON',
      () =>
        Response.json(
          { reply: '', offers: [{ bad: true }] },
          {
            status: 200,
            headers: {
              'Content-Type': SANTA_WISH_OFFER_MEDIA_TYPE,
              'x-baci-storefront-slug': 'winter-store',
            },
          }
        ),
    ],
  ])('suppresses %s structured Santa responses gracefully', async (_name, makeResponse) => {
    vi.stubGlobal('fetch', vi.fn(makeResponse));
    const { messages, options } = makeOptions();

    await expect(streamSantaReply(options)).resolves.toBeUndefined();

    expect(messages[0]?.content).toBe(
      'Santa couldn’t verify an offer just now. Please try again in a moment.'
    );
    expect(options.onCartAction).not.toHaveBeenCalled();
    expect(options.onMerchantSlug).not.toHaveBeenCalled();
  });
});
