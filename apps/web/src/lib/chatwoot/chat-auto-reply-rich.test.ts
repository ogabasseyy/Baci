import { describe, expect, it, vi } from 'vitest';
import { richReplyFixture } from './chat-auto-reply-rich.test-support';

const { binding, event, mocks, runChatAutoReply } = richReplyFixture;

const comparisonCard = {
  title: 'Compare options',
  items: [
    {
      slug: 'iphone-13',
      name: 'iPhone 13',
      priceLabel: 'From ₦385,000',
      availability: 'in_stock' as const,
    },
    {
      slug: 'samsung-galaxy-s24',
      name: 'Samsung Galaxy S24',
      priceLabel: '₦690,000',
      availability: 'in_stock' as const,
    },
  ],
};

describe('runChatAutoReply rich payload forwarding', () => {
  it('hands over without sending product content when card attribution is missing', async () => {
    const productReply = 'Look at these product cards.';
    mocks.generate.mockResolvedValueOnce({
      ok: true,
      reply: { reply: productReply, confidence: 0.9, needsHuman: false },
      cards: [{ name: 'iPhone 13', slug: 'iphone-13', currency: 'NGN' }],
    });

    expect(await runChatAutoReply(binding, event)).toBe('handed_over');
    expect(mocks.post).not.toHaveBeenCalledWith(
      binding,
      expect.objectContaining({ content: productReply })
    );
    expect(mocks.prepareCards).not.toHaveBeenCalled();
  });

  it('hands over when the verified card fails to post after the text reply', async () => {
    const cards = [{ name: 'iPhone 13', slug: 'iphone-13', currency: 'NGN' }];
    mocks.generate.mockResolvedValueOnce({
      ok: true,
      storeSlug: 'ogabassey',
      reply: {
        reply: 'Yes, it is in stock.',
        confidence: 0.9,
        needsHuman: false,
      },
      cards,
    });
    mocks.post.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

    expect(await runChatAutoReply(binding, event)).toBe('handed_over');
    expect(mocks.post).toHaveBeenNthCalledWith(
      2,
      binding,
      expect.objectContaining({ cards })
    );
    expect(mocks.status).toHaveBeenCalledWith(binding, {
      conversationId: 7,
      status: 'open',
    });
  });

  it('hands over before posting the product reply when no card has a usable action', async () => {
    const shoppingState = { version: 1, targets: [], budget: null };
    mocks.generate.mockResolvedValueOnce({
      ok: true,
      storeSlug: 'ogabassey',
      reply: {
        reply: 'The available option is the iPhone 13.',
        confidence: 0.9,
        needsHuman: false,
      },
      shoppingState,
      cards: [{ name: 'iPhone 13', slug: 'iphone-13', storefrontOnly: true }],
      comparisonCard,
    });
    mocks.prepareCards.mockResolvedValueOnce([]);
    expect(await runChatAutoReply(binding, event)).toBe('handed_over');
    expect(mocks.prepareCards).toHaveBeenCalledWith(
      binding.merchantId,
      expect.any(Array),
      'ogabassey'
    );
    expect(mocks.post).not.toHaveBeenCalledWith(
      binding,
      expect.objectContaining({
        content: 'The available option is the iPhone 13.',
      })
    );
    for (const [, message] of mocks.post.mock.calls) {
      expect(message).not.toHaveProperty('cards');
      expect(message).not.toHaveProperty('comparisonCard');
    }
    expect(mocks.status).toHaveBeenCalledWith(binding, {
      conversationId: 7,
      status: 'open',
    });
  });

  it('stays quiet when the shopper writes again while cards are prepared', async () => {
    mocks.generate.mockResolvedValueOnce({
      ok: true,
      storeSlug: 'ogabassey',
      reply: {
        reply: 'The iPhone is available.',
        confidence: 0.9,
        needsHuman: false,
      },
      cards: [{ name: 'iPhone 13', slug: 'iphone-13' }],
    });
    mocks.prepareCards.mockImplementationOnce(async (_merchantId, cards) => {
      mocks.latest.mockResolvedValueOnce(false);
      return cards;
    });

    expect(await runChatAutoReply(binding, event)).toBe('skipped');
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it('reserves time to prepare cards and reread the current conversation after late generation', async () => {
    vi.useFakeTimers();
    try {
      const cards = [{ name: 'iPhone 13', slug: 'iphone-13' }];
      mocks.generate.mockImplementationOnce(async ({ deadlineMs }) => {
        await new Promise((resolve) =>
          setTimeout(resolve, deadlineMs - Date.now() - 20)
        );
        return {
          ok: true,
          storeSlug: 'ogabassey',
          reply: {
            reply: 'The iPhone is available.',
            confidence: 0.9,
            needsHuman: false,
          },
          cards,
        };
      });
      mocks.prepareCards.mockImplementationOnce(async () => {
        await new Promise((resolve) => setTimeout(resolve, 2_990));
        return cards;
      });
      mocks.latest.mockImplementationOnce(async () => {
        await new Promise((resolve) => setTimeout(resolve, 15_990));
        return true;
      });
      const outcome = runChatAutoReply(binding, event);
      await vi.advanceTimersByTimeAsync(45_000);
      expect(await outcome).toBe('replied');
      expect(mocks.post).toHaveBeenNthCalledWith(
        2,
        binding,
        expect.objectContaining({ cards })
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    [false, false, false],
    [true, false, false],
    [true, true, false],
    [true, false, true],
    [true, false, 'catalogue'],
  ])('forwards only usable rich payloads (partial cards: %s, saved comparison: %s, discovery: %s)', async (partial, savedComparison, discovery) => {
    const specHighlights = [
      {
        productName: 'iPhone 13',
        productSlug: 'iphone-13',
        topic: 'MagSafe support' as const,
        summary: 'Supports MagSafe up to 15W.',
        source: 'https://support.apple.com/en-us/111872',
      },
    ];
    const deliveryQuote = {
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
    };
    const shoppingState = {
      version: 1,
      ...(discovery === 'catalogue'
        ? {
            catalogue: {
              family: 'tablets',
              slots: [
                { productId: crypto.randomUUID() },
                { productId: crypto.randomUUID() },
              ],
            },
          }
        : discovery
          ? {
              displayed: [
                { model: 'iphone 13', productId: 'a' },
                { model: 'galaxy s24', productId: 'b' },
              ],
            }
          : {}),
      targets: savedComparison
        ? ['iphone 13', 'galaxy s24'].map((model) => ({
            model,
            storage: [],
            colors: [],
            conditions: [],
          }))
        : [],
      budget: null,
    };
    mocks.generate.mockResolvedValueOnce({
      ok: true,
      storeSlug: 'ogabassey',
      reply: {
        reply: 'Here is how they compare.',
        confidence: 0.9,
        needsHuman: false,
      },
      cards: [
        { name: 'iPhone 13', slug: 'iphone-13', currency: 'NGN' },
        {
          name: 'Samsung Galaxy S24',
          slug: 'samsung-galaxy-s24',
          currency: 'NGN',
        },
      ],
      comparisonCard,
      specHighlights,
      deliveryQuote,
      shoppingState,
    });
    if (partial)
      mocks.prepareCards.mockImplementationOnce(async (_merchant, cards) =>
        cards.slice(0, 1)
      );
    const outcome = await runChatAutoReply(binding, event);
    if (savedComparison || discovery) {
      expect(outcome).toBe('handed_over');
      expect(mocks.status).toHaveBeenCalledWith(binding, {
        conversationId: 7,
        status: 'open',
      });
      expect(
        mocks.post.mock.calls.every(
          ([, payload]) =>
            !payload.contentAttributes?.ekaette_shopping_state && !payload.cards
        )
      ).toBe(true);
      const posts = mocks.post.mock.calls.length;
      expect(
        await runChatAutoReply(binding, {
          ...event,
          id: event.id + 1,
          content: 'How much is the second one?',
          conversation: { ...event.conversation, status: 'open' },
        })
      ).toBe('skipped');
      expect(mocks.post).toHaveBeenCalledTimes(posts);
      return;
    }
    expect(outcome).toBe('replied');
    expect(mocks.post).toHaveBeenNthCalledWith(
      1,
      binding,
      expect.objectContaining({
        content: partial
          ? expect.stringContaining(
              'I could only link the product options shown below.'
            )
          : 'Here is how they compare.',
        specHighlights,
        deliveryQuote,
      })
    );
    expect(mocks.post).toHaveBeenNthCalledWith(
      2,
      binding,
      expect.objectContaining({
        comparisonCard: partial ? undefined : comparisonCard,
        contentAttributes: { ekaette_shopping_state: shoppingState },
      })
    );
  });
});
