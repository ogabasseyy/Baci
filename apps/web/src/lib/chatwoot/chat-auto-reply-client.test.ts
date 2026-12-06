import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getConversationSnapshot,
  postAssistantMessage,
  setConversationLabels,
  setConversationStatus,
} from './chat-auto-reply-client';
import * as commerceContextConfig from './commerce-context-config';
import { stubFetch } from './merchant-inbox-client.test-support';

const binding = {
  merchantId: '11111111-1111-4111-8111-111111111111',
  accountId: 2,
  inboxId: 20,
  apiAccessToken: 'synthetic-agent-token-aaaa',
  botApiAccessToken: 'synthetic-bot-token-bbbb',
  apiOrigin: 'https://chat.example.test',
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const header = (init: unknown) =>
  ((init as RequestInit).headers as Record<string, string>).api_access_token;

describe('chat auto-reply provider client', () => {
  it('posts the reply as the bot, publicly', async () => {
    const fetchMock = stubFetch(() => ({ body: {} }));
    const ok = await postAssistantMessage(binding, {
      conversationId: 7,
      content: 'Hello — happy to help.',
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(ok).toBe(true);
    expect(new URL(String(url)).pathname).toBe(
      '/api/v1/accounts/2/conversations/7/messages'
    );
    expect(header(init)).toBe('synthetic-bot-token-bbbb');
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({
      content: 'Hello - happy to help.',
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

  it.each([
    [20, '/savings-synthetic/smartphones/iphone-13', true],
    [20, '/smartphones/iphone-13', false],
    [20, '/other-shop/smartphones/iphone-13', false],
    [20, '/savings-synthetic/smartphones/apple/iphone-13?arm=pilot', true],
    [99, '/savings-synthetic/smartphones/iphone-13', true],
    [null, '/savings-synthetic/smartphones/iphone-13', true],
    [null, '/Savings-Synthetic/smartphones/iphone-13', true],
    [null, '/smartphones/iphone-13', false],
    [20, '//unexpected.example/iphone-13', false],
  ] as const)('shows a first-party Options link for storefront-only cards (inbox %s, path %s)', async (inboxId, productPath, showLink) => {
    vi.stubEnv('EKAETTE_CHATWOOT_CONTEXT_ENABLED', 'true');
    vi.stubEnv(
      'EKAETTE_CHATWOOT_CONTEXT_BINDINGS',
      JSON.stringify(
        inboxId === null
          ? []
          : [
              {
                merchantId: binding.merchantId,
                inboxId,
                origin: 'https://store.example.test',
                websiteToken: 'synthetic-website-token',
              },
            ]
      )
    );
    const fetchMock = stubFetch(() => ({ body: {} }));
    await postAssistantMessage(binding, {
      conversationId: 7,
      content: 'iPhone 13',
      cards: [
        {
          name: 'iPhone 13',
          slug: 'iphone-13',
          productPath,
          storeSlug: 'savings-synthetic',
          priceLabel: '₦385,000',
          storefrontOnly: true,
        },
      ],
    });
    const [item] = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))
      .content_attributes.items;
    if (showLink) {
      expect(item.actions[0]).toMatchObject({
        payload: 'baci-storefront-product',
        uri: productPath,
      });
    }
    expect(
      item.actions.filter(
        (action: { payload?: string }) =>
          action.payload !== 'baci-storefront-product'
      )
    ).toEqual(
      showLink
        ? [
            {
              type: 'link',
              text: 'Options',
              uri: `${inboxId === 20 ? 'https://store.example.test' : 'https://usebaci.com'}${productPath}`,
            },
          ]
        : []
    );
  });

  it('posts the reply and public Options link if the widget binding lookup throws unexpectedly', async () => {
    vi.spyOn(
      commerceContextConfig,
      'getChatwootTenantBinding'
    ).mockImplementation(() => {
      throw new Error('Synthetic lookup failure');
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetchMock = stubFetch(() => ({ body: {} }));
    const result = await postAssistantMessage(binding, {
      conversationId: 7,
      content: 'iPhone 13',
      cards: [
        {
          name: 'iPhone 13',
          slug: 'iphone-13',
          storeSlug: 'savings-synthetic',
          productPath: '/savings-synthetic/smartphones/iphone-13',
          storefrontOnly: true,
        },
      ],
    });

    expect(result).toBe(true);
    expect(
      JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))
    ).toMatchObject({
      content: 'iPhone 13',
      content_attributes: {
        items: [
          {
            actions: [
              { payload: 'baci-storefront-product' },
              {
                text: 'Options',
                uri: 'https://usebaci.com/savings-synthetic/smartphones/iphone-13',
              },
            ],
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
