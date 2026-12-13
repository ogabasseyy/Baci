import { describe, expect, it, vi } from 'vitest';
import {
  chatReplyFixture,
  setupStagingChat,
} from './chat-auto-reply.test-support';

const { generateChatAutoReply, input, mocks, reply } = chatReplyFixture;
describe('Ekaette staging checkout', () => {
  setupStagingChat();
  it('leaves data collection to the active checkout panel', async () => {
    vi.stubEnv('EKAETTE_CHATWOOT_CHECKOUT_ENABLED', 'true');
    mocks.generate.mockResolvedValue({
      object: { ...reply, checkoutHelp: true },
    });
    const result = await generateChatAutoReply({
      ...input,
      question: 'I am ready to check out',
    });
    expect(result).toMatchObject({
      ok: true,
      suggestions: ['review_checkout'],
    });
    expect(result).not.toHaveProperty('checkoutNameRequested');
    if (result.ok)
      expect(result.reply.reply).not.toMatch(/first and last name/i);
  });
  it('does not offer the previous product when the requested model is unverified', async () => {
    vi.stubEnv('EKAETTE_CHATWOOT_CHECKOUT_ENABLED', 'true');
    mocks.generate.mockResolvedValue({
      object: {
        ...reply,
        intent: 'add_to_cart',
        cartProductQuery: 'iPhone 14',
      },
    });
    const history = [
      {
        role: 'assistant' as const,
        content: 'iPhone 13',
        productCard: true as const,
      },
    ];
    const different = await generateChatAutoReply({
      ...input,
      history,
      question: 'I want to buy the iPhone 14 on Pay Small Small',
    });
    expect(different).toMatchObject({
      ok: true,
      reply: {
        reply:
          'I’d be glad to help you find that! Which model are you looking for?',
      },
    });
    expect(different).not.toHaveProperty('suggestions');
    expect(different).not.toHaveProperty('cards');
  });

  it('captures a name supplied in response to the conversational checkout prompt', async () => {
    vi.stubEnv('EKAETTE_CHATWOOT_CHECKOUT_ENABLED', 'true');
    mocks.generate.mockResolvedValue({
      object: {
        ...reply,
        confidence: 0.95,
        checkoutName: { firstName: 'Ada', lastName: 'Obi' },
      },
    });
    await expect(
      generateChatAutoReply({
        ...input,
        history: [
          {
            role: 'assistant',
            content: 'Please, what’s your name and surname?',
            checkoutNameRequested: true,
          },
        ],
        question: 'Put it under Ada Obi, please.',
      })
    ).resolves.toMatchObject({
      ok: true,
      checkoutName: { firstName: 'Ada', lastName: 'Obi' },
      reply: { reply: 'Thanks. I’ve added your name to the checkout here.' },
    });
  });

  it('captures a name after the initial review_checkout prompt and falls through for non-name questions', async () => {
    vi.stubEnv('EKAETTE_CHATWOOT_CHECKOUT_ENABLED', 'true');
    mocks.generate.mockResolvedValueOnce({
      object: {
        checkoutName: { firstName: 'Ada', lastName: 'Obi' },
      },
    });
    await expect(
      generateChatAutoReply({
        ...input,
        history: [
          {
            role: 'assistant',
            content: 'I can help you check out here.',
            checkoutNameRequested: true,
          },
        ],
        question: 'Ada Obi',
      })
    ).resolves.toMatchObject({
      ok: true,
      checkoutName: { firstName: 'Ada', lastName: 'Obi' },
      reply: { reply: 'Thanks. I’ve added your name to the checkout here.' },
    });

    mocks.generate
      .mockResolvedValueOnce({
        object: { checkoutName: null, shoppingQuestion: true },
      })
      .mockResolvedValueOnce({
        object: {
          ...reply,
          reply: 'The iPhone 16 starts from ₦621,600.',
        },
      });
    await expect(
      generateChatAutoReply({
        ...input,
        history: [
          {
            role: 'assistant',
            content: 'I can help you check out here.',
            checkoutNameRequested: true,
          },
        ],
        question: 'Wait, how much is iPhone 16?',
      })
    ).resolves.toMatchObject({
      ok: true,
      reply: { reply: 'The iPhone 16 starts from ₦621,600.' },
    });
  });

  it('offers help for a payment question without issuing a cart action', async () => {
    vi.stubEnv('EKAETTE_CHATWOOT_CHECKOUT_ENABLED', 'true');
    mocks.generate.mockResolvedValue({
      object: {
        ...reply,
        reply: 'Want me to add it to your cart?',
        suggestions: ['add_to_cart'],
      },
    });
    const result = await generateChatAutoReply({
      ...input,
      question: 'How much would I need to put down?',
      history: [{ role: 'assistant', content: 'iPhone 13', productCard: true }],
    });
    expect(result).toMatchObject({ ok: true, suggestions: ['add_to_cart'] });
    expect(result).not.toHaveProperty('cartAction');
  });

  it.each([
    'Put am for my cart, blue 128 gigs used.',
    'Yep, that used blue 128 one.',
    'I’ll take the used blue 128 GB version.',
  ])('turns a cart decision into a canonical, variant-scoped action for %s', async (question) => {
    vi.stubEnv('EKAETTE_CHATWOOT_CHECKOUT_ENABLED', 'true');
    const options = [
      { axis: 'color', value: 'blue' },
      { axis: 'storage', value: '128GB' },
      { axis: 'condition', value: 'used' },
    ];
    mocks.generate.mockResolvedValue({
      object: {
        ...reply,
        reply:
          'Sure thing! I have pulled up the blue 128GB used iPhone 13 for you.',
        confidence: 0.95,
        intent: 'add_to_cart',
        cartProductQuery: 'iPhone 13',
        cartAdd: true,
        cartOptions: options,
      },
    });
    await expect(
      generateChatAutoReply({ ...input, question })
    ).resolves.toMatchObject({
      ok: true,
      reply: {
        reply:
          'Sure thing! I have pulled up the blue 128GB used iPhone 13 for you.',
      },
      cartAction: { slug: 'iphone-13', options },
      cards: [{ slug: 'iphone-13' }],
    });
  });

  it('does not issue cartAction or swallow Ekaette’s greeting when options have not been chosen yet', async () => {
    vi.stubEnv('EKAETTE_CHATWOOT_CHECKOUT_ENABLED', 'true');
    mocks.search.mockResolvedValue({
      products: [
        {
          name: 'iPhone 11',
          slug: 'iphone-11',
          brand: 'Apple',
          price: 244318.19,
          stock: 4,
          has_variants: true,
        },
      ],
    });
    mocks.generate.mockResolvedValue({
      object: {
        ...reply,
        reply:
          'Hello! Welcome — I would be happy to help you get an iPhone 11. Please tap Options below to choose your preferred storage and condition.',
        confidence: 0.95,
        intent: 'add_to_cart',
        cartProductQuery: 'iPhone 11',
        cartAdd: true,
      },
    });

    const result = await generateChatAutoReply({
      ...input,
      question: 'I want to buy iPhone 11',
    });

    expect(result).toMatchObject({
      ok: true,
      cards: [{ slug: 'iphone-11' }],
      reply: {
        reply:
          'Hello! Welcome — I would be happy to help you get an iPhone 11. Please tap Options below to choose your preferred storage and condition.',
      },
    });
    expect(result).not.toHaveProperty('cartAction');
  });

  it('reconciles the reply when a cart product is only found in the post-generation lookup', async () => {
    vi.stubEnv('EKAETTE_CHATWOOT_CHECKOUT_ENABLED', 'true');
    mocks.search.mockImplementation(async ({ query }: { query: string }) =>
      query === 'iPhone 15'
        ? {
            products: [
              {
                name: 'iPhone 15',
                slug: 'iphone-15',
                brand: 'Apple',
                price: 950000,
                stock: 3,
                has_variants: true,
              },
            ],
            total: 1,
          }
        : { products: [], total: 0 }
    );
    mocks.generate.mockResolvedValue({
      object: {
        ...reply,
        reply: "I couldn't find that item in our current catalog.",
        confidence: 0.95,
        intent: 'add_to_cart',
        cartProductQuery: 'iPhone 15',
        cartAdd: true,
      },
    });

    const result = await generateChatAutoReply({
      ...input,
      question: 'Add the one we talked about earlier to my cart',
    });

    expect(result).toMatchObject({
      ok: true,
      cards: [{ slug: 'iphone-15' }],
      reply: {
        reply:
          'Hello! Welcome. Here is the iPhone 15. Please pick your preferred option below, then tap Add to cart or let me know which one you’d like.',
      },
    });
  });
});
