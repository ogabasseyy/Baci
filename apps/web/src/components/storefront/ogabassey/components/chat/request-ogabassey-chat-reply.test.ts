import { beforeEach, describe, expect, it, vi } from 'vitest';
import { storefrontAgentUiContract } from '@/schemas/storefront-agent-ui-contract';
import { requestOgabasseyChatReply } from './request-ogabassey-chat-reply';

const responseEvent = {
  intent: 'discover' as const,
  products: [
    {
      brand: 'Apple',
      category: 'Smartphones',
      description: null,
      hasVariants: false,
      id: 'product-1',
      imageUrl: null,
      manageStock: false,
      name: 'iPhone 16',
      price: 1_200_000,
      slug: 'iphone-16',
      stock: null,
    },
  ],
  title: 'Products I found',
  type: 'present_products' as const,
};

describe('requestOgabasseyChatReply', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    global.fetch = vi.fn();
  });

  it.each(['other-store', undefined])('rejects product cards for an unverified storefront: %s', async (slug) => {
    vi.mocked(global.fetch).mockResolvedValueOnce(new Response(
      JSON.stringify({version: 1, events: [responseEvent], text: 'A phone from another store.'}),
      { headers: {
        'Content-Type': storefrontAgentUiContract.mediaType,
        ...(slug ? {'x-baci-santa-merchant-slug': slug} : {}),
      } },
    ));
    await expect(requestOgabasseyChatReply(false, [], 'Show me phones', 'ogabassey')).rejects.toThrow('Chat storefront could not be verified');
  });

  it('requests the exact card selection and leaves room for the latest turn', async () => {
    vi.stubEnv('NEXT_PUBLIC_OGABASSEY_DIRECT_CHAT', 'true');
    try {
      vi.mocked(global.fetch).mockResolvedValueOnce(new Response('Available', {
        headers: { 'x-baci-santa-merchant-slug': 'ogabassey' },
      }));
      const history = Array.from({ length: 60 }, (_, i) => ({
        role: i % 2 ? 'model' as const : 'user' as const,
        text: String(i),
      }));
      await requestOgabasseyChatReply(false, history, 'Still available?', 'ogabassey');
      const request = vi.mocked(global.fetch).mock.calls[0]?.[1];
      expect(request?.headers).toMatchObject({
        [storefrontAgentUiContract.productSelectionHeader]: '1',
      });
      const { messages } = JSON.parse(String(request?.body));
      expect(messages).toHaveLength(50);
      expect(messages[0].content).toBe('11');
      expect(messages.at(-1)).toEqual({role: 'user', content: 'Still available?'});
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('preserves option identity for stores outside the direct chat pilot', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(new Response('Available', {
      headers: { 'x-baci-santa-merchant-slug': 'shoe-store' },
    }));
    await requestOgabasseyChatReply(false, [], 'Show me shoes', 'shoe-store');
    expect(vi.mocked(global.fetch).mock.calls[0]?.[1]?.headers).toMatchObject({
      [storefrontAgentUiContract.productSelectionHeader]: '1',
    });
  });

  it('opts the standard widget into the agent UI response contract', async () => {
    window.localStorage.setItem(
      'ogabassey_chat_session_id',
      'og_chat_existing_session_1234'
    );
    vi.mocked(global.fetch).mockResolvedValueOnce(
      new Response('Plain response', {
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'x-baci-santa-merchant-slug': 'ogabassey',
        },
      })
    );

    await requestOgabasseyChatReply(false, [], 'Show me phones', 'ogabassey');

    expect(global.fetch).toHaveBeenCalledWith(
      '/api/chat',
      expect.objectContaining({
        headers: expect.objectContaining({
          Accept: storefrontAgentUiContract.mediaType,
          'x-baci-storefront-slug': 'ogabassey',
        }),
      })
    );
    const request = vi.mocked(global.fetch).mock.calls[0]?.[1];
    expect(JSON.parse(String(request?.body))).toMatchObject({
      sessionId: 'og_chat_existing_session_1234',
    });
  });

  it('accepts only the server-attested order action for the current storefront', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(new Response('Choose an order.', { headers: {
      'x-baci-santa-merchant-slug': 'ogabassey', 'x-baci-chat-action': 'orders',
    } }));
    await expect(requestOgabasseyChatReply(false, [], 'Track my order', 'ogabassey')).resolves.toMatchObject({ action: 'orders', merchantSlug: 'ogabassey' });
    expect(vi.mocked(global.fetch).mock.calls[0]?.[1]?.headers).toMatchObject({ 'x-baci-chat-order-actions': '1' });
  });

  it.each([
    { slug: 'other-store', action: 'orders' },
    { slug: 'ogabassey', action: 'cancel-now' },
    { slug: '', action: 'orders' },
  ])('rejects action headers without a matching attested tenant and allowlisted action: %j', async ({ slug, action }) => {
    vi.mocked(global.fetch).mockResolvedValueOnce(new Response('Choose an order.', { headers: {
      'x-baci-santa-merchant-slug': slug, 'x-baci-chat-action': action,
    } }));
    const result = requestOgabasseyChatReply(false, [], 'Track my order', 'ogabassey');
    if (slug === 'ogabassey') await expect(result).resolves.not.toHaveProperty('action');
    else await expect(result).rejects.toThrow('Chat storefront could not be verified');
  });

  it('preserves an attested order action in the validated agent UI envelope', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(new Response(JSON.stringify({ version: 1, events: [], text: 'Choose an order.' }), { headers: {
      'Content-Type': storefrontAgentUiContract.mediaType, 'x-baci-santa-merchant-slug': 'ogabassey', 'x-baci-chat-action': 'orders',
    } }));
    await expect(requestOgabasseyChatReply(false, [], 'Track my order', 'ogabassey')).resolves.toMatchObject({ action: 'orders', merchantSlug: 'ogabassey' });
  });

  it.each([
    ['other-store', encodeURIComponent(JSON.stringify({ version: 1, targets: [], budget: null }))],
    ['ogabassey', 'malformed-state-header'],
  ])('drops unusable shopping state for %s', async (slug, shoppingState) => {
    vi.mocked(global.fetch).mockResolvedValueOnce(new Response('Here is a phone.', {
      headers: {
        'x-baci-santa-merchant-slug': slug,
        'x-baci-shopping-state': shoppingState,
      },
    }));
    const reply = requestOgabasseyChatReply(false, [], 'Which phone?', 'ogabassey');
    if (slug === 'ogabassey') await expect(reply).resolves.not.toHaveProperty('shoppingState');
    else await expect(reply).rejects.toThrow('Chat storefront could not be verified');
  });

  it('never accepts or requests order actions in Santa mode', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(new Response('Hello.', { headers: {
      'x-baci-santa-merchant-slug': 'ogabassey', 'x-baci-chat-action': 'orders',
    } }));
    const reply = await requestOgabasseyChatReply(true, [], 'Track my order', 'ogabassey');
    expect(reply).not.toHaveProperty('action');
    expect(vi.mocked(global.fetch).mock.calls[0]?.[1]?.headers).not.toHaveProperty('x-baci-chat-order-actions');
  });

  it('sends product-card references with a follow-up question', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(new Response('Checking.'));

    await requestOgabasseyChatReply(
      false,
      [
        {
          role: 'model',
          text: 'I found these live catalog options for you.',
          uiEvents: [responseEvent],
        },
      ],
      'Add that one'
    );

    const request = vi.mocked(global.fetch).mock.calls[0]?.[1];
    expect(JSON.parse(String(request?.body))).toMatchObject({
      messages: [
        {
          role: 'assistant',
          content: expect.stringContaining(
            JSON.stringify([[{ id: 'product-1', name: 'iPhone 16', slug: 'iphone-16' }]])
          ),
        },
        { role: 'user', content: 'Add that one' },
      ],
    });
  });

  it('validates and returns server-provided product events', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          events: [responseEvent],
          text: 'I found one phone.',
          version: 1,
        }),
        {
          headers: { 'Content-Type': storefrontAgentUiContract.mediaType },
        }
      )
    );

    await expect(
      requestOgabasseyChatReply(false, [], 'Show me phones')
    ).resolves.toEqual({
      events: [responseEvent],
      text: 'I found one phone.',
    });
  });

  it('rejects unregistered UI fields instead of rendering them', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          events: [{ ...responseEvent, html: '<script>alert(1)</script>' }],
          text: 'Unsafe response.',
          version: 1,
        }),
        {
          headers: { 'Content-Type': storefrontAgentUiContract.mediaType },
        }
      )
    );

    await expect(
      requestOgabasseyChatReply(false, [], 'Show me phones')
    ).rejects.toThrow('invalid agent UI response');
  });

  it('keeps Santa on its existing text transport', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(
      new Response('Ho ho ho!', {
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      })
    );

    await expect(
      requestOgabasseyChatReply(true, [], 'I want a gift', 'ogabassey')
    ).resolves.toEqual({ events: [], text: 'Ho ho ho!' });

    const request = vi.mocked(global.fetch).mock.calls[0]?.[1];
    expect(request?.headers).not.toMatchObject({
      Accept: storefrontAgentUiContract.mediaType,
    });
    expect(request?.headers).toMatchObject({
      'x-baci-storefront-slug': 'ogabassey',
    });
    expect(JSON.parse(String(request?.body))).not.toHaveProperty('sessionId');
  });

  it('returns the attested tenant slug when the response carries one', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(
      new Response('Ho ho ho!', {
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'x-baci-santa-merchant-slug': 'winter-store',
        },
      })
    );

    await expect(
      requestOgabasseyChatReply(true, [], 'I want a gift', 'winter-store')
    ).resolves.toEqual({
      events: [],
      text: 'Ho ho ho!',
      merchantSlug: 'winter-store',
    });
  });

  it('omits the tenant slug when the response carries none', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(
      new Response('Ho ho ho!', {
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      })
    );

    await expect(
      requestOgabasseyChatReply(true, [], 'I want a gift', 'ogabassey')
    ).resolves.toEqual({ events: [], text: 'Ho ho ho!' });
  });
  it.each([true, false])('passes the opaque shopping checkpoint back only for the attested store (Santa %s)', async (santa) => {
    const checkpoint = 'ek1.02020202-2222-4444-8888-123456789012';
    vi.mocked(global.fetch).mockImplementation(async () =>
      new Response('Here are your choices.', {
        headers: {
          'x-baci-santa-merchant-slug': 'ogabassey',
          'x-baci-shopping-state': checkpoint,
        },
      })
    );
    const first = await requestOgabasseyChatReply(
      santa, [], 'Show me an iPhone 15', 'ogabassey'
    );
    expect(first.shoppingState).toBe(checkpoint);
    await requestOgabasseyChatReply(
      santa, [{ ...first, role: 'model' }], 'How much?', 'ogabassey'
    );
    expect(vi.mocked(global.fetch).mock.lastCall?.[1]?.headers).toMatchObject({
      'x-baci-shopping-state': checkpoint,
    });
  });

  it('resumes the revised checkpoint without sending the support transcript', async () => {
    const token = 'ek1.02020202-2222-4444-8888-123456789012';
    vi.mocked(global.fetch).mockResolvedValueOnce(new Response('Welcome back', {
      headers: { 'x-baci-santa-merchant-slug': 'ogabassey' }
    }));
    await requestOgabasseyChatReply(false, [
      { role: 'model', text: 'Your pick', merchantSlug:'ogabassey', shoppingState:'old' },
      { role:'model', text:'Staff handover', supportOnly:true, merchantSlug:'ogabassey', shoppingState: token },
      { role:'user', text:'Private comment', supportOnly:true },
      { role:'model', text:'Staff answer', supportOnly:true }
    ], 'How much now?', 'ogabassey');
    const init = vi.mocked(global.fetch).mock.lastCall?.[1];
    expect(init?.headers).toMatchObject({'x-baci-shopping-state':token});
    expect(init?.body).not.toMatch(/Staff|Private/);
  });

  it('carries the typed end of service across more than one shopping question', async()=>{
    const answer=(end=false)=>new Response(end?'Open Orders':'A laptop',{headers:{
      'x-baci-santa-merchant-slug':'ogabassey',
      ...(end?{'x-baci-chat-boundary':'service-complete'}:{})
    }});
    vi.mocked(global.fetch).mockResolvedValueOnce(answer(true)).mockResolvedValueOnce(answer()).mockResolvedValueOnce(answer());
    const end=await requestOgabasseyChatReply(false,[],'Where is my order?','ogabassey');
    const history=[{role:'user' as const,text:'Where is my order?'},{...end,role:'model' as const}];
    const product=await requestOgabasseyChatReply(false,history,'Gaming laptop','ogabassey');
    await requestOgabasseyChatReply(false,[...history,{role:'user',text:'Gaming laptop'},{...product,role:'model'}],'Is it in stock?','ogabassey');
    const body=vi.mocked(global.fetch).mock.lastCall?.[1]?.body;
    expect(body).not.toMatch(/order/i);
    expect(body).toContain('Gaming laptop');
  });
});
