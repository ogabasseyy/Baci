import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getConversationSnapshot,
  postAssistantMessage,
  setConversationLabels,
  setConversationStatus,
} from './chat-auto-reply-client';
import { stubFetch } from './merchant-inbox-client.test-support';

const binding = {
  merchantId: '11111111-1111-4111-8111-111111111111',
  accountId: 2,
  inboxId: 20,
  apiAccessToken: 'synthetic-agent-token-aaaa',
  botApiAccessToken: 'synthetic-bot-token-bbbb',
  apiOrigin: 'https://chat.example.test',
};

afterEach(() => vi.unstubAllGlobals());

const header = (init: unknown) =>
  ((init as RequestInit).headers as Record<string, string>).api_access_token;

describe('chat auto-reply provider client', () => {
  it('posts the reply as the bot, publicly', async () => {
    const fetchMock = stubFetch(() => ({ body: {} }));
    const ok = await postAssistantMessage(binding, {
      conversationId: 7,
      content: 'Hello',
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(ok).toBe(true);
    expect(new URL(String(url)).pathname).toBe(
      '/api/v1/accounts/2/conversations/7/messages'
    );
    expect(header(init)).toBe('synthetic-bot-token-bbbb');
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({
      content: 'Hello',
      message_type: 'outgoing',
      private: false,
    });
  });

  it('carries content attributes when given', async () => {
    const fetchMock = stubFetch(() => ({ body: {} }));
    await postAssistantMessage(binding, {
      conversationId: 7,
      content: 'Hello',
      contentAttributes: { k: [1] },
    });
    const [, init] = fetchMock.mock.calls[0];
    expect(JSON.parse(String((init as RequestInit).body))).toMatchObject({
      content_attributes: { k: [1] },
    });
  });

  it('binds assistant suggestions to the customer message being answered', async () => {
    const fetchMock = stubFetch(() => ({ body: {} }));
    await postAssistantMessage(binding, {
      conversationId: 7,
      content: 'Here are two phones.',
      followUps: { for_message_id: 42, actions: ['compare_products'] },
    });
    expect(
      JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))
    ).toMatchObject({
      content_attributes: {
        ekaette_follow_ups: {
          for_message_id: 42,
          actions: ['compare_products'],
        },
      },
    });
  });

  it('emits rich comparison, spec highlights, delivery quote, and card highlights alongside standard cards', async () => {
    const fetchMock = stubFetch(() => ({ body: {} }));
    await postAssistantMessage(binding, {
      conversationId: 7,
      content: 'Here are the delivery and spec details.',
      specHighlights: [
        {
          productName: 'iPhone 13',
          productSlug: 'iphone-13',
          topic: 'MagSafe support',
          summary: 'Supports MagSafe up to 15W.',
          source: 'https://support.apple.com/en-us/111872',
        },
      ],
      deliveryQuote: {
        state: 'Lagos',
        currency: 'NGN',
        options: [
          {
            displayName: 'Lagos Same-Day Delivery',
            price: 4500,
            currency: 'NGN',
          },
        ],
        timelineNote: 'Same-day delivery via GIG Logistics.',
      },
    });
    expect(
      JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))
    ).toMatchObject({
      content_attributes: {
        ekaette_spec_highlights: [
          expect.objectContaining({ productSlug: 'iphone-13' }),
        ],
        ekaette_delivery_quote: expect.objectContaining({ state: 'Lagos' }),
      },
    });

    await postAssistantMessage(binding, {
      conversationId: 7,
      content: 'iPhone 13, Samsung Galaxy S24',
      cards: [
        {
          name: 'iPhone 13',
          slug: 'iphone-13',
          brand: 'Apple',
          priceLabel: 'From ₦385,000',
          highlight: 'Used/New · 128GB, 256GB',
        },
        {
          name: 'Samsung Galaxy S24',
          slug: 'samsung-galaxy-s24',
          brand: 'Samsung',
          priceLabel: '₦690,000',
        },
      ],
      comparisonCard: {
        title: 'Compare options',
        items: [
          {
            slug: 'iphone-13',
            name: 'iPhone 13',
            priceLabel: 'From ₦385,000',
            availability: 'in_stock',
          },
          {
            slug: 'samsung-galaxy-s24',
            name: 'Samsung Galaxy S24',
            priceLabel: '₦690,000',
            availability: 'in_stock',
          },
        ],
      },
    });
    expect(
      JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))
    ).toMatchObject({
      content_type: 'cards',
      content_attributes: {
        ekaette_comparison_card: expect.objectContaining({
          title: 'Compare options',
        }),
        items: [
          expect.objectContaining({
            title: 'iPhone 13',
            description: 'Apple\nFrom ₦385,000\nUsed/New · 128GB, 256GB',
          }),
          expect.objectContaining({
            title: 'Samsung Galaxy S24',
            description: 'Samsung\n₦690,000',
          }),
        ],
      },
    });
  });

  it('includes options alongside the card without changing the provider item format', async () => {
    const fetchMock = stubFetch(() => ({ body: {} }));
    const initialProduct = {
      name: 'iPhone 13',
      slug: 'iphone-13',
      currency: 'NGN',
      availability: 'in_stock' as const,
      price: 385000,
      variants: [],
    };
    await postAssistantMessage(binding, {
      conversationId: 7,
      content: 'iPhone 13',
      cards: [{ name: 'iPhone 13', slug: 'iphone-13', initialProduct }],
    });
    expect(
      JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))
    ).toMatchObject({
      content_attributes: {
        items: [{ title: 'iPhone 13' }],
        ekaette_product_options: {
          prepared_at: expect.any(Number),
          products: [initialProduct],
        },
      },
    });
  });

  it('posts a product card using the widget’s existing product action', async () => {
    const fetchMock = stubFetch(() => ({ body: {} }));
    await postAssistantMessage(binding, {
      conversationId: 7,
      content: 'iPhone 13',
      cards: [
        {
          name: 'iPhone 13',
          slug: 'iphone-13',
          imageUrl: 'https://cdn.example.test/phone.avif',
          productPath: '/savings-synthetic/smartphones/iphone-13',
          priceLabel: 'From ₦385,000',
        },
        {
          name: 'iPhone 13 mini',
          slug: 'iphone-13-mini',
        },
      ],
    });
    expect(
      JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))
    ).toMatchObject({
      private: false,
      content_type: 'cards',
      content_attributes: {
        items: [
          {
            title: 'iPhone 13',
            media_url: 'https://cdn.example.test/phone.avif',
            description: '\nFrom ₦385,000',
            actions: [
              { type: 'link', uri: '/savings-synthetic/smartphones/iphone-13' },
              { type: 'postback', payload: 'product:iphone-13' },
            ],
          },
          {
            title: 'iPhone 13 mini',
            actions: [{ type: 'postback', payload: 'product:iphone-13-mini' }],
          },
        ],
      },
    });
  });

  it('posts a private note when asked', async () => {
    const fetchMock = stubFetch(() => ({ body: {} }));
    await postAssistantMessage(binding, {
      conversationId: 7,
      content: 'note',
      isPrivate: true,
    });
    const body = JSON.parse(
      String((fetchMock.mock.calls[0][1] as RequestInit).body)
    );
    expect(body.private).toBe(true);
  });

  it('moves the status as the bot', async () => {
    const fetchMock = stubFetch(() => ({ body: {} }));
    await setConversationStatus(binding, { conversationId: 7, status: 'open' });
    const [url, init] = fetchMock.mock.calls[0];
    expect(new URL(String(url)).pathname).toBe(
      '/api/v1/accounts/2/conversations/7/toggle_status'
    );
    expect(header(init)).toBe('synthetic-bot-token-bbbb');
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({
      status: 'open',
    });
  });

  it('sets labels with the agent credential', async () => {
    const fetchMock = stubFetch(() => ({ body: {} }));
    await setConversationLabels(binding, {
      conversationId: 7,
      labels: ['handled-by-ai'],
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(new URL(String(url)).pathname).toBe(
      '/api/v1/accounts/2/conversations/7/labels'
    );
    expect(header(init)).toBe('synthetic-agent-token-aaaa');
  });

  it('reports a refusal or an outage as false, without logging secrets', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    stubFetch(() => ({ status: 401 }));
    expect(
      await postAssistantMessage(binding, { conversationId: 7, content: 'x' })
    ).toBe(false);
    stubFetch(() => new Error('down'));
    expect(
      await setConversationStatus(binding, {
        conversationId: 7,
        status: 'open',
      })
    ).toBe(false);
    expect(JSON.stringify(error.mock.calls)).not.toContain('synthetic-');
    expect(JSON.stringify(error.mock.calls)).toContain('/:id/');
  });

  it('reads the live status and labels with the agent credential', async () => {
    const fetchMock = stubFetch(() => ({
      body: { status: 'pending', labels: ['vip'], extra: 1 },
    }));
    expect(await getConversationSnapshot(binding, 7)).toEqual({
      status: 'pending',
      labels: ['vip'],
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(new URL(String(url)).pathname).toBe(
      '/api/v1/accounts/2/conversations/7'
    );
    expect((init as RequestInit).method).toBe('GET');
    expect(header(init)).toBe('synthetic-agent-token-aaaa');
  });

  it('returns null when the live conversation cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    stubFetch(() => ({ status: 500 }));
    expect(await getConversationSnapshot(binding, 7)).toBeNull();
    stubFetch(() => ({ body: { nonsense: true } }));
    expect(await getConversationSnapshot(binding, 7)).toBeNull();
  });
});
