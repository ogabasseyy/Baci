import { afterEach, describe, expect, it, vi } from 'vitest';
import { postAssistantMessage } from './chat-auto-reply-client';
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

describe('storefront-only Chatwoot cards', () => {
  it.each([
    [20, '/savings-synthetic/smartphones/iphone-13', true],
    [20, '/smartphones/iphone-13', false],
    [20, '/other-shop/smartphones/iphone-13', false],
    [20, '/savings-synthetic/smartphones/iphone-13?arm=pilot', true],
    [20, '/savings-synthetic/smartphones/apple/iphone-13?arm=pilot', false],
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
              uri:
                inboxId === 20
                  ? `https://store.example.test${productPath.slice('/savings-synthetic'.length)}`
                  : `https://usebaci.com${productPath}`,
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
});
