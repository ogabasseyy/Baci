import { afterEach, expect, it, vi } from 'vitest';
import { getStorefrontProductHref } from '@/lib/storefront-product-href';
import { postAssistantMessage } from './chat-auto-reply-client';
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
});

it.each([
  ['/savings-synthetic/smartphones/iphone-13', true],
  ['/savings--synthetic/smartphones/iphone-13', true],
  ['/savings-synthetic/smartphones/iphone-13-r1.1', true],
  ['/savings-synthetic/smartphones/.', false],
  ['/savings-synthetic/smartphones/iphone-13?arm=pilot', true],
  ['/savings-synthetic/electron%C3%ADca/caf%C3%A9-phone', true],
  ['/savings-synthetic/smartphones/%2e%2e', false],
  ['/savings-synthetic/smartphones/%2Fanother-store', false],
  ['/savings-synthetic/%252Fanother-store/iphone-13', false],
  ['/savings-synthetic/smartphones/%E9', false],
  [
    getStorefrontProductHref(
      { id: 'iphone-13', name: 'iPhone 13', category: null },
      '/savings-synthetic'
    ),
    true,
  ],
  ['/smartphones/iphone-13', false],
  ['/other-shop/smartphones/iphone-13', false],
  ['/savings-synthetic/smartphones/apple/iphone-13', false],
] as const)('posts the standard Options link only for a verified storefront route %s', async (productPath, verified) => {
  const fetchMock = stubFetch(() => ({ body: {} }));
  const storeSlug = productPath.startsWith('/savings--synthetic/')
    ? 'savings--synthetic'
    : 'savings-synthetic';
  const sent = await postAssistantMessage(binding, {
    conversationId: 7,
    content: 'iPhone 13',
    cards: [
      {
        name: 'iPhone 13',
        slug: 'iphone-13',
        storeSlug,
        productPath,
        storefrontOnly: true,
      },
    ],
  });
  if (!verified) {
    expect(sent).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    return;
  }
  const [item] = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))
    .content_attributes.items;
  expect(sent).toBe(true);
  expect(item.actions).toEqual([
    {
      type: 'link',
      text: 'View product',
      uri: productPath,
      payload: 'baci-storefront-product',
    },
    {
      type: 'link',
      text: 'Options',
      uri: `https://usebaci.com${productPath}`,
    },
  ]);
});

it('posts an actionable card when a different storefront-only card is rejected', async () => {
  const fetchMock = stubFetch(() => ({ body: {} }));
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const validCard = { name: 'iPhone 13', slug: 'iphone-13' };
  const invalidCard = {
    name: 'Unverified product',
    slug: 'other',
    storeSlug: 'savings-synthetic',
    productPath: '/another-store/smartphones/other',
    storefrontOnly: true,
  };

  await expect(
    postAssistantMessage(binding, {
      conversationId: 7,
      content: `${validCard.name}, ${invalidCard.name}`,
      cards: [validCard, invalidCard],
      cartAction: { for_message_id: 10, slug: invalidCard.slug, options: [] },
    })
  ).resolves.toBe(true);

  const payload = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
  expect(payload.content).toBe(validCard.name);
  expect(payload.content_attributes.items).toMatchObject([
    { title: validCard.name, actions: [{ text: 'Options' }] },
  ]);
  expect(payload.content_attributes).not.toHaveProperty('ekaette_cart_action');
  expect(warn).toHaveBeenCalledWith('[chat-auto-reply] product cards omitted', {
    requested: 2,
    omitted: 1,
  });
});
