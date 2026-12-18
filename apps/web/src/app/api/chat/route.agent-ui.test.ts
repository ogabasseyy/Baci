import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLlmChatResponse } from '@/lib/llm-chat';
import { storefrontAgentUiContract } from '@/schemas/storefront-agent-ui-contract';

let llmServerUrl: string | undefined;
let ollamaBaseUrl: string | undefined;
let ollamaResponseText = '';
let ollamaError: Error | null = null;
let ollamaStreamError: Error | null = null;
let ollamaExecutedToolNameBeforeFailure = '';
let ollamaExecutedToolResultBeforeFailure = '';
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('@/ai/provider', () => ({ checkRateLimit: () => ({ allowed: true }) }));
vi.mock('@/lib/agentic/agentic-chat-tenant', () => ({
  resolveAgenticChatTenant: vi.fn(async () => ({
    agenticCheckoutEnabled: true,
    businessName: 'Demo Store',
    currencyCode: 'NGN',
    merchantId: 'merchant-1',
    merchantSlug: 'demo-store',
    priceNegotiationEnabled: true,
  })),
}));
vi.mock('@/env', () => ({
  getAiChatProvider: () => (llmServerUrl ? 'llm' : 'ollama'),
  getAiChatModel: () => 'gemma4:e4b',
  getOllamaBaseUrl: () => ollamaBaseUrl,
  getOllamaBasicAuth: () => undefined,
  getLlmServerUrl: () => llmServerUrl,
  getLlmServerBearer: () => 'test-only-bearer',
  getLlmChatModel: () => 'gemma-4-e4b',
}));
vi.mock('./ollama-chat-tool-runtime', () => ({
  executeAgenticChatToolForOllama: vi.fn(),
}));
vi.mock('./run-chat-provider-chain', () => ({
  GEMINI_PROVIDER_TIMEOUT_MS: 25_000,
  runChatProviderChain: vi.fn(),
}));
vi.mock('@/lib/llm-chat', () => ({ createLlmChatResponse: vi.fn() }));
vi.mock('@/lib/sanitize', () => ({ sanitizeHtml: (value: string) => value }));
vi.mock('@/lib/ollama-agentic-chat', () => ({
  createOllamaAgenticChatResponse: async (options: {
    onToolExecuted: (
      call: { function: { name: string } },
      result: string
    ) => void;
  }) => {
    options.onToolExecuted(
      { function: { name: ollamaExecutedToolNameBeforeFailure } },
      ollamaExecutedToolResultBeforeFailure
    );
    if (ollamaError) throw ollamaError;
    if (ollamaStreamError)
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.error(ollamaStreamError);
          },
        })
      );
    return new Response(ollamaResponseText);
  },
}));

import { POST } from './route';

afterEach(() => {
  llmServerUrl = undefined;
  ollamaError = null;
  ollamaStreamError = null;
});
function makeAgentUiRequest(body: unknown): Request {
  return new Request('http://localhost:3000/api/chat', {
    method: 'POST',
    headers: {
      Accept: storefrontAgentUiContract.mediaType,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
}

describe('chat route agent UI', () => {
  it('passes view-only cart guidance to the LLM server when catalog routing defers', async () => {
    llmServerUrl = 'https://llm.example.test';
    vi.mocked(createLlmChatResponse).mockResolvedValueOnce(
      new Response('Open the product page to add an item.')
    );
    const request = makeAgentUiRequest({
      messages: [{ role: 'user', content: 'How do I add a product?' }],
    });
    request.headers.set(storefrontAgentUiContract.viewOnlyCartHeader, '1');

    const response = await POST(request);

    expect(response.status).toBe(200);
    const messages = vi
      .mocked(createLlmChatResponse)
      .mock.calls.at(-1)?.[0].messages;
    expect(messages?.[0]?.content).toContain(
      'open the product page to add items'
    );
    expect(messages?.[0]?.content).toContain(
      'Never claim an item was added in chat'
    );
    expect(await response.json()).toMatchObject({ events: [] });
  });

  it('attests the storefront on the static fallback after a commerce tool ran', async () => {
    ollamaBaseUrl = 'https://ollama.example.com';
    ollamaExecutedToolNameBeforeFailure = 'createVirtualAccount';
    ollamaExecutedToolResultBeforeFailure = JSON.stringify({
      success: false,
      orderId: 'order-1',
    });
    ollamaError = new Error('Chat returned an empty completion');
    const response = await POST(
      makeAgentUiRequest({
        messages: [{ role: 'user', content: 'Create payment account' }],
      })
    );
    expect(response.headers.get('x-baci-chat-fallback')).toBe('static');
    expect(response.headers.get('x-baci-santa-merchant-slug')).toBe(
      'demo-store'
    );
  });

  it.each([
    null,
    'generation',
    'stream',
  ] as const)('returns trusted product UI events with failure: %s', async (failure) => {
    ollamaBaseUrl = 'https://ollama.example.com';
    ollamaResponseText = 'I found one phone.';
    if (failure === 'generation') ollamaError = new Error('generation failed');
    if (failure === 'stream') ollamaStreamError = new Error('stream failed');
    ollamaExecutedToolNameBeforeFailure = 'searchProducts';
    ollamaExecutedToolResultBeforeFailure = JSON.stringify({
      products: [
        {
          brand: 'Apple',
          category: 'Smartphones',
          description: 'Current catalog product',
          has_variants: false,
          id: 'product-1',
          image_url: 'https://cdn.example.com/iphone.jpg',
          manage_stock: true,
          name: 'iPhone 16',
          price: 1_200_000,
          slug: 'iphone-16',
          status: 'active',
          stock: 3,
        },
      ],
      total: 1,
    });

    const response = await POST(
      makeAgentUiRequest({
        messages: [{ role: 'user', content: 'Show me phones' }],
      })
    );

    expect(response.headers.get('content-type')).toBe(
      `${storefrontAgentUiContract.mediaType}; charset=utf-8`
    );
    expect(await response.json()).toEqual({
      events: [
        expect.objectContaining({
          intent: 'discover',
          products: [
            expect.objectContaining({
              id: 'product-1',
              name: 'iPhone 16',
            }),
          ],
          type: 'present_products',
        }),
      ],
      text: failure
        ? 'I found these live catalog options for you.'
        : 'I found one phone.',
      version: 1,
    });
  });
});
