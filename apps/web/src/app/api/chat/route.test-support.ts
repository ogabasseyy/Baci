import { afterEach, beforeEach, vi } from 'vitest';

const { generateTextWithChainMock } = vi.hoisted(() => ({
  generateTextWithChainMock: vi.fn(),
}));

const serviceReceipts = vi.hoisted(() => new Map<string, unknown>());
vi.mock('@/lib/redis', () => ({
  getRedis: () => ({
    get: async (key: string) => serviceReceipts.get(key),
    set: (key: string, value: unknown) => {
      serviceReceipts.set(key, value);
      return Promise.resolve('OK');
    },
  }),
}));
// ---- Test fixtures ----
const TEST_LLM_SERVER_URL = 'https://llm.example.com';
const TEST_LLM_SERVER_BEARER = 'a'.repeat(64);

function defaults() {
  return {
    rateLimitAllowed: true,
    rateLimitResetIn: 0,
    generateTextResult: { text: 'AI response' },
    generateTextError: null as Error | null,
    ollamaBaseUrl: undefined as string | undefined,
    ollamaBasicAuth: undefined as string | undefined,
    ollamaExecutedToolNameBeforeFailure: null as string | null,
    ollamaExecutedToolResultBeforeFailure: null as string | null,
    ollamaError: null as Error | null,
    ollamaStreamError: null as Error | null,
    ollamaResponseText: 'Gemma response',
    llmServerUrl: undefined as string | undefined,
    llmServerBearer: undefined as string | undefined,
    llmChatModel: 'gemma-4-e4b',
    llmError: null as Error | null,
    llmStreamError: null as Error | null,
    llmResponseText: 'LLM response',
    chatProvider: 'auto' as 'auto' | 'gemini' | 'llm' | 'ollama',
    mockTenant: {
      agenticCheckoutEnabled: true,
      businessName: 'Demo Store',
      currencyCode: 'NGN',
      merchantId: 'merchant-1',
      merchantSlug: 'demo-store',
      priceNegotiationEnabled: true,
    } as {
      agenticCheckoutEnabled: boolean;
      businessName: string;
      chatFallbackCopy?: string;
      currencyCode: string;
      merchantId: string;
      merchantSlug: string;
      priceNegotiationEnabled: boolean;
    } | null,
  };
}
const routeState = defaults();
// ---- Mocks ----

vi.mock('ai', () => ({
  generateText: vi.fn(() => {
    if (routeState.generateTextError) throw routeState.generateTextError;
    return Promise.resolve(routeState.generateTextResult);
  }),
}));

vi.mock('@/ai/generate-text-with-chain', () => ({
  generateTextWithChain: generateTextWithChainMock,
}));

vi.mock('next/headers', () => ({
  headers: vi.fn(async () => ({
    get: (name: string) => {
      if (name === 'x-forwarded-for') return '127.0.0.1';
      if (name === 'x-real-ip') return '127.0.0.1';
      return null;
    },
  })),
}));

vi.mock('@/ai/provider', () => ({
  ACTIVE_TEXT_MODEL_NAME: 'gemini-2.5-flash',
  FALLBACK_TEXT_MODEL_NAME: 'gemini-2.5-flash-lite',
  checkRateLimit: vi.fn(() =>
    routeState.rateLimitAllowed
      ? { allowed: true }
      : { allowed: false, resetIn: routeState.rateLimitResetIn }
  ),
  activeTextModel: 'mock-model',
  fallbackTextModel: 'mock-fallback-model',
}));

vi.mock('@/lib/agentic/agentic-chat-tenant', () => ({
  resolveAgenticChatTenant: vi.fn(async () => routeState.mockTenant),
}));

// The fast catalog path is covered by its own route and flow tests. Keep the
// provider-chain regression suite independent of catalog network access.
vi.mock('./fast-catalog-flow', () => ({
  tryFastCatalogChat: vi.fn(async () => null),
}));

vi.mock('@/env', () => ({
  getAiChatProvider: vi.fn(() => routeState.chatProvider),
  getAiChatModel: vi.fn(() => 'gemma4:e4b'),
  getOllamaBaseUrl: vi.fn(() => routeState.ollamaBaseUrl),
  getOllamaBasicAuth: vi.fn(() => routeState.ollamaBasicAuth),
  getLlmServerUrl: vi.fn(() => routeState.llmServerUrl),
  getLlmServerBearer: vi.fn(() => routeState.llmServerBearer),
  getLlmChatModel: vi.fn(() => routeState.llmChatModel),
}));

vi.mock('@/lib/llm-chat', () => ({
  createLlmChatResponse: vi.fn(() => {
    if (routeState.llmError) {
      return Promise.reject(routeState.llmError);
    }

    if (routeState.llmStreamError) {
      const streamError = routeState.llmStreamError;
      return Promise.resolve(
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.error(streamError);
            },
          }),
          {
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          }
        )
      );
    }

    return Promise.resolve(
      new Response(routeState.llmResponseText, {
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      })
    );
  }),
}));

vi.mock('@/lib/ollama-agentic-chat', () => ({
  createOllamaAgenticChatResponse: vi.fn(
    (options: {
      executeToolCall: (call: {
        function: { name: string; arguments?: unknown };
      }) => Promise<string>;
      onToolExecuted?: (
        call: { function: { name: string } },
        result: string
      ) => void;
    }) => {
      if (routeState.ollamaExecutedToolNameBeforeFailure) {
        options.onToolExecuted?.(
          {
            function: { name: routeState.ollamaExecutedToolNameBeforeFailure },
          },
          routeState.ollamaExecutedToolResultBeforeFailure ?? JSON.stringify({})
        );
      }

      if (routeState.ollamaError) {
        return Promise.reject(routeState.ollamaError);
      }

      if (routeState.ollamaStreamError) {
        const streamError = routeState.ollamaStreamError;

        return Promise.resolve(
          new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                controller.error(streamError);
              },
            }),
            {
              headers: { 'Content-Type': 'text/plain; charset=utf-8' },
            }
          )
        );
      }

      return Promise.resolve(
        new Response(routeState.ollamaResponseText, {
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        })
      );
    }
  ),
}));

const catalogRpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/public', () => ({
  createPublicClient: () => ({ rpc: catalogRpc }),
}));
vi.mock('@/ai/chat-tool-handlers', () => ({
  handleSearchProducts: vi.fn(async () => ({ products: [] })),
  handleGetProductDetails: vi.fn(async () => ({ product: null })),
  handleCreateVirtualAccount: vi.fn(async () => ({ account: null })),
  handleCheckPaymentStatus: vi.fn(async () => ({ status: 'pending' })),
  handleGetRecommendations: vi.fn(async () => ({ recommendations: [] })),
  handleAddToCart: vi.fn(async () => ({ success: true })),
}));

vi.mock('@/ai/chat-order-cancellation', () => ({
  handleCancelOrder: vi.fn(async () => ({
    success: true,
    status: 'cancelled',
    orderId: 'order-1',
  })),
}));

vi.mock('@/ai/chat-tools', () => ({
  searchProductsSchema: { parse: vi.fn() },
  getProductDetailsSchema: { parse: vi.fn() },
  createVirtualAccountSchema: { parse: vi.fn() },
  checkPaymentStatusSchema: { parse: vi.fn() },
  cancelOrderSchema: { parse: vi.fn() },
  getRecommendationsSchema: { parse: vi.fn() },
  addToCartSchema: { parse: vi.fn() },
  CHECKOUT_TOOL_NAMES: [
    'createVirtualAccount',
    'checkPaymentStatus',
    'cancelOrder',
  ],
  TOOL_DESCRIPTIONS: {
    searchProducts: 'Search products',
    getProductDetails: 'Get product details',
    createVirtualAccount: 'Create virtual account',
    checkPaymentStatus: 'Check payment status',
    cancelOrder: 'Cancel order',
    getRecommendations: 'Get recommendations',
    addToCart: 'Add to cart',
  },
}));

vi.mock('@/lib/sanitize', () => ({
  sanitizeHtml: vi.fn((input: string) => input),
}));

// ---- Import handler AFTER mocks ----
import { generateText as generateTextImpl } from 'ai';
import { getAiChatModel as getAiChatModelImpl } from '@/env';
import { createLlmChatResponse as createLlmChatResponseImpl } from '@/lib/llm-chat';
import { createOllamaAgenticChatResponse as createOllamaAgenticChatResponseImpl } from '@/lib/ollama-agentic-chat';
import { sanitizeHtml as sanitizeHtmlImpl } from '@/lib/sanitize';
import { POST as POSTImpl } from './route';
import { generateRouteChainAttempt } from './route-chain.test-support';

beforeEach(() => {
  vi.resetAllMocks();
  serviceReceipts.clear();
  Object.assign(routeState, defaults());
  generateTextWithChainMock.mockImplementation(generateRouteChainAttempt);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

export {
  catalogRpc,
  generateTextWithChainMock,
  routeState,
  serviceReceipts,
  TEST_LLM_SERVER_BEARER,
  TEST_LLM_SERVER_URL,
};
export const POST = POSTImpl;
export const getAiChatModel = getAiChatModelImpl;
export const generateText = generateTextImpl;
export const sanitizeHtml = sanitizeHtmlImpl;
export const createLlmChatResponse = createLlmChatResponseImpl;
export const createOllamaAgenticChatResponse =
  createOllamaAgenticChatResponseImpl;
