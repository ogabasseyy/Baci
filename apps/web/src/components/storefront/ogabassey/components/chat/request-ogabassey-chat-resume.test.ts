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
beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    global.fetch = vi.fn();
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
