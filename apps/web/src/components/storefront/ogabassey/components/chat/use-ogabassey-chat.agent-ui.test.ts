import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { storefrontAgentUiContract } from '@/schemas/storefront-agent-ui-contract';

const chatMocks = vi.hoisted(() => ({
  addToCart: vi.fn(),
  parseSantaActions: vi.fn(),
  setIsCartOpen: vi.fn(),
  stripSantaActions: vi.fn((content: string) => content),
}));

// Mock useCart before importing the hook
vi.mock('@/hooks/cart', () => ({
  useCart: vi.fn(() => ({
    addToCart: chatMocks.addToCart,
    setIsCartOpen: chatMocks.setIsCartOpen,
  })),
}));

// Mock Santa action helpers to avoid coupling these hook tests to parser details.
vi.mock('@/components/storefront/santa-chat/types', () => ({
  parseSantaActions: chatMocks.parseSantaActions,
  stripSantaActions: chatMocks.stripSantaActions,
}));

import { DEFAULT_OGABASSEY_CHAT_ERROR_FALLBACK } from './types';
import { useOgabasseyChat } from './use-ogabassey-chat';

describe('useOgabasseyChat - agent UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    global.fetch = vi.fn();
  });
  it('appends a fallback assistant message and clears loading when fetch rejects', async () => {
    // Arrange
    vi.mocked(global.fetch).mockRejectedValueOnce(new Error('Network failure'));
    const { result } = renderHook(() => useOgabasseyChat({ isSanta: false }));

    // Act
    await act(async () => {
      await result.current.handleSend('Show me phones');
    });

    // Assert
    expect(result.current.messages.at(-1)).toMatchObject({
      role: 'model',
      text: DEFAULT_OGABASSEY_CHAT_ERROR_FALLBACK,
    });
    expect(result.current.isLoading).toBe(false);
  });

  it('stores validated generative UI events on the assistant message', async () => {
    const event = {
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
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          events: [event],
          text: 'Here is one phone.',
          version: 1,
        }),
        { headers: { 'Content-Type': storefrontAgentUiContract.mediaType } }
      )
    );

    const { result } = renderHook(() => useOgabasseyChat({ isSanta: false }));

    await act(async () => {
      await result.current.handleSend('Show me phones');
    });

    const responseMessage = result.current.messages.at(-1);
    expect(responseMessage?.text).toBe('Here is one phone.');
    expect(responseMessage?.uiEvents).toEqual([event]);
  });

  it('reuses a tenant-attested product ID over a neutral reply, then clears it when the reply changes context', async () => {
    const state = encodeURIComponent(JSON.stringify({
      version: 1,
      targets: [{ model: 'iphone 15', storage: [256], colors: [], conditions: ['used'] }],
      productIds: ['22222222-2222-4222-8222-222222222222'],
      budget: null,
    }));
    const send = vi.mocked(global.fetch);
    send.mockResolvedValueOnce(new Response('Here is the used iPhone 15.', {
      headers: {
        'x-baci-santa-merchant-slug': 'ogabassey',
        'x-baci-shopping-state': state,
      },
    }));
    const attestedReply = { headers: { 'x-baci-santa-merchant-slug': 'ogabassey' } };
    send.mockResolvedValueOnce(new Response('You’re welcome.', attestedReply));
    send.mockResolvedValueOnce(new Response('Here’s how to track your order.', attestedReply));
    send.mockResolvedValueOnce(new Response('Which product?', attestedReply));
    const { result } = renderHook(() => useOgabasseyChat({ isSanta: false, storefrontSlug: 'ogabassey' }));

    for (const question of ['Show me a used iPhone 15.', 'Thanks', 'Track my order.', 'How much is it?']) {
      await act(async () => { await result.current.handleSend(question); });
    }

    expect(send.mock.calls[2]?.[1]?.headers).toMatchObject({ 'x-baci-shopping-state': state });
    expect(send.mock.calls[3]?.[1]?.headers).not.toHaveProperty('x-baci-shopping-state');
  });
});
