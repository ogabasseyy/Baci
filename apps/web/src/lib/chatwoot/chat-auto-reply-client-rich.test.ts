import { afterEach, describe, expect, it, vi } from 'vitest';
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

afterEach(() => vi.unstubAllGlobals());

describe('chat auto-reply provider client rich payloads', () => {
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
        timelineNote: 'Estimated delivery to Lagos: Same day.',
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
});
