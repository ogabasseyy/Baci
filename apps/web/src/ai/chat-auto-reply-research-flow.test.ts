import { describe, expect, it, vi } from 'vitest';
import {
  chatReplyFixture,
  setupStagingChat,
} from './chat-auto-reply.test-support';

const { generateChatAutoReply, input, mocks, reply } = chatReplyFixture;
describe('Ekaette staging research', () => {
  setupStagingChat();
  it('runs a single manufacturer search with a public model and topic only', async () => {
    const answer = 'The iPhone 13 supports MagSafe.';
    mocks.generate.mockResolvedValue({
      object: { ...reply, intent: 'details', researchTopic: 'MagSafe support' },
    });
    const fetchMock = vi.fn().mockResolvedValue(
      Response.json({
        id: 'resp_research_chat_1',
        created_at: 1_700_000_000,
        model: 'gpt-6-luna',
        status: 'completed',
        output: [
          {
            type: 'web_search_call',
            id: 'ws_chat_1',
            status: 'completed',
            action: { type: 'search', query: 'iPhone 13 MagSafe' },
          },
          {
            type: 'message',
            id: 'msg_chat_1',
            role: 'assistant',
            content: [
              {
                type: 'output_text',
                text: answer,
                annotations: [
                  {
                    type: 'url_citation',
                    start_index: 0,
                    end_index: answer.length,
                    title: 'Apple Support',
                    url: 'https://support.apple.com/en-us/111872?utm_source=openai',
                  },
                ],
              },
            ],
          },
        ],
        usage: { input_tokens: 40, output_tokens: 15 },
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await generateChatAutoReply({
      ...input,
      question:
        'Does the iPhone 13 have MagSafe? I am shopper@example.invalid.',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const request = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(request).toMatchObject({
      model: 'gpt-6-luna',
      store: false,
      max_tool_calls: 1,
      reasoning: { effort: 'none' },
      tools: [
        { type: 'web_search', filters: { allowed_domains: ['apple.com'] } },
      ],
    });
    const serializedInput = JSON.stringify(request.input);
    expect(serializedInput).toContain('iPhone 13 (128GB, Used)');
    expect(serializedInput).not.toContain('@example.invalid');
    expect(result).toMatchObject({
      ok: true,
      reply: {
        reply: `${answer}\nSource: https://support.apple.com/en-us/111872`,
      },
      specHighlights: [
        {
          productName: 'iPhone 13 (128GB, Used)',
          productSlug: 'iphone-13',
          topic: 'MagSafe support',
          summary: answer,
          source: 'https://support.apple.com/en-us/111872',
        },
      ],
    });
    expect(mocks.generate).toHaveBeenCalledOnce();
  });

  it.each([
    ['development', 'How much is the iPhone 13?'],
    ['production', 'Does the iPhone 13 have MagSafe?'],
    ['development', 'Does the iPhone 130 have MagSafe?'],
    ['development', 'Does the iPhone 13 Pro have MagSafe?'],
    ['development', 'How much is the iPhone 13 with MagSafe?'],
  ])('skips search for %s chat asking %s', async (environment, question) => {
    vi.stubEnv('NODE_ENV', environment);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await generateChatAutoReply({ ...input, question });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.generate).toHaveBeenCalledOnce();
  });

  it('lets the shopper add the named catalog item via the product card', async () => {
    mocks.generate.mockResolvedValue({
      object: { ...reply, intent: 'add_to_cart', reply: 'I added it.' },
    });
    await expect(
      generateChatAutoReply({
        ...input,
        question: 'Add the iPhone 13 to my cart.',
      })
    ).resolves.toMatchObject({
      ok: true,
      cards: [{ name: 'iPhone 13 (128GB, Used)', slug: 'iphone-13' }],
      reply: {
        reply:
          'Hello! Welcome. Here is the iPhone 13 (128GB, Used). Please pick your preferred option below, then tap Add to cart or let me know which one you’d like.',
      },
    });
  });

  it('offers orders only when the shopper asks about a past order', async () => {
    vi.stubEnv('EKAETTE_CHATWOOT_CHECKOUT_ENABLED', 'true');
    mocks.generate.mockResolvedValueOnce({
      object: { ...reply, orderHelp: true },
    });
    await expect(
      generateChatAutoReply({
        ...input,
        question: 'Where is my order?',
      })
    ).resolves.toMatchObject({ ok: true, suggestions: ['orders'] });
    expect(mocks.generate).toHaveBeenCalledOnce();

    mocks.generate.mockResolvedValue({
      object: {
        ...reply,
        intent: 'recommend',
        suggestions: ['orders', 'browse_phones'],
      },
    });
    await expect(
      generateChatAutoReply({
        ...input,
        question: 'Do you have any phones?',
      })
    ).resolves.toMatchObject({ ok: true, suggestions: ['browse_phones'] });
  });

  it('uses normal chat when the provider has no trusted citation', async () => {
    mocks.generate.mockResolvedValue({
      object: { ...reply, intent: 'details', researchTopic: 'MagSafe support' },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        Response.json({
          status: 'completed',
          output: [
            { type: 'web_search_call', status: 'completed' },
            {
              type: 'message',
              content: [
                {
                  type: 'output_text',
                  text: 'Unverified answer.',
                  annotations: [
                    { type: 'url_citation', url: 'https://not-apple.com/' },
                  ],
                },
              ],
            },
          ],
        })
      )
    );
    await generateChatAutoReply({
      ...input,
      question: 'Does the iPhone 13 have MagSafe?',
    });
    expect(mocks.generate).toHaveBeenCalledOnce();
  });

  it('enables Pay-in-Full product cards and checkout in production when EKAETTE_CHATWOOT_CHECKOUT_ENABLED=true without Pay Small Small guidance', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('EKAETTE_CHATWOOT_CHECKOUT_ENABLED', 'true');
    mocks.generate.mockResolvedValueOnce({
      object: {
        ...reply,
        intent: 'add_to_cart',
        cartProductQuery: 'iPhone 13',
        cartAdd: false,
      },
    });
    const result = await generateChatAutoReply({
      ...input,
      question: 'Can I add an iPhone 13 to my cart?',
    });
    expect(result).toMatchObject({
      ok: true,
      cards: [{ slug: 'iphone-13' }],
    });
    const systemPrompt = String(mocks.generate.mock.calls[0]?.[0]?.system);
    expect(systemPrompt).toContain('cartProductQuery');
    expect(systemPrompt).not.toContain('Pay Small Small checkout guidance');
  });

  it('falls back to extracted product terms when full-sentence catalog search returns no matches', async () => {
    vi.stubEnv('OXYGEN_STOREFRONT_STAGING_ENABLED', 'false');
    vi.stubEnv('EKAETTE_CHATWOOT_CHECKOUT_ENABLED', 'true');
    mocks.search
      .mockResolvedValueOnce({ products: [], total: 0 })
      .mockResolvedValueOnce({
        products: [
          {
            id: 'p-16',
            name: 'iPhone 16',
            slug: 'iphone-16',
            price: 1_200_000,
            category: 'smartphones',
            brand: 'Apple',
            has_variants: true,
            has_condition_offers: false,
            image_url: 'https://cdn.example.test/iphone16.avif',
          },
        ],
        total: 1,
      });
    mocks.generate.mockResolvedValueOnce({
      object: {
        ...reply,
        intent: 'recommend',
        productSlugs: ['iphone-16'],
      },
    });
    const result = await generateChatAutoReply({
      ...input,
      question:
        '[SYNTHETIC QA TEST] Hi Ekaette, what iPhone 16 options do you have in stock?',
    });
    expect(mocks.search).toHaveBeenNthCalledWith(1, {
      query:
        '[SYNTHETIC QA TEST] Hi Ekaette, what iPhone 16 options do you have in stock?',
    });
    expect(mocks.search).toHaveBeenNthCalledWith(2, { query: 'iPhone 16' });
    expect(result).toMatchObject({
      ok: true,
      cards: [{ slug: 'iphone-16' }],
    });
  });
});
