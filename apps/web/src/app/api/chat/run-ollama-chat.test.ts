import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ generate: vi.fn(), execute: vi.fn() }));
vi.mock('@/lib/ollama-agentic-chat', () => ({
  createOllamaAgenticChatResponse: mocks.generate,
}));

import { runOllamaChat } from './run-ollama-chat';

const options = {
  agenticCheckoutEnabled: true,
  baseUrl: 'https://ollama.example.com',
  model: 'test-model',
  currency: { code: 'NGN', locale: 'en-NG', symbol: '₦' },
  merchantName: 'Demo Store',
  timeoutMs: 60_000,
  executeToolCall: mocks.execute,
};

beforeEach(() => {
  vi.resetAllMocks();
});

it('returns the buffered successful response', async () => {
  mocks.generate.mockResolvedValue(new Response('Hello'));
  const response = await runOllamaChat(
    new Request('https://example.com'),
    [],
    options
  );
  expect(await response?.text()).toBe('Hello');
});

it('returns null to allow cloud fallback when no result was captured', async () => {
  mocks.generate.mockRejectedValue(new Error('Unavailable'));
  const response = await runOllamaChat(
    new Request('https://example.com'),
    [],
    options
  );
  expect(response).toBeNull();
});

it('uses the route-owned tool executor without resolving credentials itself', async () => {
  const call = {
    function: { name: 'getProductDetails', arguments: { productId: 'phone' } },
  };
  mocks.execute.mockResolvedValue('catalog result');
  mocks.generate.mockImplementation(
    async ({ executeToolCall }: Pick<typeof options, 'executeToolCall'>) => {
      return new Response(await executeToolCall(call));
    }
  );
  const response = await runOllamaChat(
    new Request('https://example.com'),
    [],
    options
  );
  expect(await response?.text()).toBe('catalog result');
  expect(mocks.execute).toHaveBeenCalledWith(call);
});

it('passes the remaining route budget to the ollama backend', async () => {
  mocks.generate.mockResolvedValue(new Response('Hello'));
  await runOllamaChat(new Request('https://example.com'), [], {
    ...options,
    timeoutMs: 12_345,
  });

  expect(mocks.generate).toHaveBeenCalledWith(
    expect.objectContaining({ timeoutMs: 12_345 })
  );
});

it('does not advertise or execute cart actions for a product-page-only client', async () => {
  const call = {
    function: { name: 'addToCart', arguments: { productId: 'p1' } },
  };
  mocks.generate.mockImplementation(
    async ({
      executeToolCall,
      tools,
    }: Pick<typeof options, 'executeToolCall'> & {
      tools: Array<{ function: { name: string } }>;
    }) => {
      expect(tools.map(({ function: tool }) => tool.name)).not.toContain(
        'addToCart'
      );
      return new Response(await executeToolCall(call));
    }
  );

  const result = await runOllamaChat(new Request('https://example.com'), [], {
    ...options,
    cartCardsEnabled: false,
  });
  expect(await result?.text()).toContain('Open the product page');
  expect(mocks.execute).not.toHaveBeenCalled();
});
