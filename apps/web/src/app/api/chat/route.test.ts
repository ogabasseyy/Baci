import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CUSTOMER_CHAT_FALLBACK_TEXT } from './route-helpers';

const { generateTextWithChainMock } = vi.hoisted(() => ({
  generateTextWithChainMock: vi.fn(),
}));

const serviceReceipts = vi.hoisted(() => new Map<string, unknown>());
vi.mock('@/lib/redis', () => ({
  getRedis: () => ({
    get: async (key: string) => serviceReceipts.get(key),
    set: async (key: string, value: unknown) => {
      serviceReceipts.set(key, value);
      return 'OK';
    },
  }),
}));
// ---- Test fixtures ----
const TEST_LLM_SERVER_URL = 'https://llm.example.com';
const TEST_LLM_SERVER_BEARER = 'a'.repeat(64);

// ---- Module-scope mutable state for controlling mocks ----
let rateLimitAllowed = true;
let rateLimitResetIn = 0;
let generateTextResult = { text: 'AI response' };
let generateTextError: Error | null = null;
let ollamaBaseUrl: string | undefined;
let ollamaBasicAuth: string | undefined;
let ollamaExecutedToolNameBeforeFailure: string | null = null;
let ollamaExecutedToolResultBeforeFailure: string | null = null;
let ollamaError: Error | null = null;
let ollamaStreamError: Error | null = null;
let ollamaResponseText = 'Gemma response';
let llmServerUrl: string | undefined;
let llmServerBearer: string | undefined;
let llmChatModel = 'gemma-4-e4b';
let llmError: Error | null = null;
let llmStreamError: Error | null = null;
let llmResponseText = 'LLM response';
let chatProvider: 'auto' | 'gemini' | 'llm' | 'ollama' = 'auto';
let mockTenant: {
  agenticCheckoutEnabled: boolean;
  businessName: string;
  chatFallbackCopy?: string;
  currencyCode: string;
  merchantId: string;
  merchantSlug: string;
  priceNegotiationEnabled: boolean;
} | null = {
  agenticCheckoutEnabled: true,
  businessName: 'Demo Store',
  currencyCode: 'NGN',
  merchantId: 'merchant-1',
  merchantSlug: 'demo-store',
  priceNegotiationEnabled: true,
};

// ---- Mocks ----

vi.mock('ai', () => ({
  generateText: vi.fn(() => {
    if (generateTextError) throw generateTextError;
    return Promise.resolve(generateTextResult);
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
    rateLimitAllowed
      ? { allowed: true }
      : { allowed: false, resetIn: rateLimitResetIn }
  ),
  activeTextModel: 'mock-model',
  fallbackTextModel: 'mock-fallback-model',
}));

vi.mock('@/lib/agentic/agentic-chat-tenant', () => ({
  resolveAgenticChatTenant: vi.fn(async () => mockTenant),
}));

// The fast catalog path is covered by its own route and flow tests. Keep the
// provider-chain regression suite independent of catalog network access.
vi.mock('./fast-catalog-flow', () => ({
  tryFastCatalogChat: vi.fn(async () => null),
}));

vi.mock('@/env', () => ({
  getAiChatProvider: vi.fn(() => chatProvider),
  getAiChatModel: vi.fn(() => 'gemma4:e4b'),
  getOllamaBaseUrl: vi.fn(() => ollamaBaseUrl),
  getOllamaBasicAuth: vi.fn(() => ollamaBasicAuth),
  getLlmServerUrl: vi.fn(() => llmServerUrl),
  getLlmServerBearer: vi.fn(() => llmServerBearer),
  getLlmChatModel: vi.fn(() => llmChatModel),
}));

vi.mock('@/lib/llm-chat', () => ({
  createLlmChatResponse: vi.fn(() => {
    if (llmError) {
      return Promise.reject(llmError);
    }

    if (llmStreamError) {
      const streamError = llmStreamError;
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
      new Response(llmResponseText, {
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      })
    );
  }),
}));

vi.mock('@/lib/ollama-agentic-chat', () => ({
  createOllamaAgenticChatResponse: vi.fn(
    async (options: {
      executeToolCall: (call: {
        function: { name: string; arguments?: unknown };
      }) => Promise<string>;
      onToolExecuted?: (
        call: { function: { name: string } },
        result: string
      ) => void;
    }) => {
      if (ollamaExecutedToolNameBeforeFailure) {
        options.onToolExecuted?.(
          {
            function: { name: ollamaExecutedToolNameBeforeFailure },
          },
          ollamaExecutedToolResultBeforeFailure ?? JSON.stringify({})
        );
      }

      if (ollamaError) {
        return Promise.reject(ollamaError);
      }

      if (ollamaStreamError) {
        const streamError = ollamaStreamError;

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
        new Response(ollamaResponseText, {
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
import { generateText } from 'ai';
import { getAiChatModel } from '@/env';
import { createLlmChatResponse } from '@/lib/llm-chat';
import { createOllamaAgenticChatResponse } from '@/lib/ollama-agentic-chat';
import { sanitizeHtml } from '@/lib/sanitize';
import { POST } from './route';
import { generateRouteChainAttempt } from './route-chain.test-support';

// ---- Helpers ----

function makeRequest(body: unknown): Request {
  return new Request('http://localhost:3000/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function makeAbortedRequest(body: unknown): Request {
  const controller = new AbortController();
  const request = new Request('http://localhost:3000/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: controller.signal,
  });
  controller.abort();
  return request;
}

function makeInvalidJsonRequest(): Request {
  return new Request('http://localhost:3000/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{invalid json',
  });
}

// ---- Tests ----

describe('POST /api/chat', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    rateLimitAllowed = true;
    rateLimitResetIn = 0;
    generateTextResult = { text: 'AI response' };
    generateTextError = null;
    ollamaBaseUrl = undefined;
    ollamaBasicAuth = undefined;
    ollamaExecutedToolNameBeforeFailure = null;
    ollamaExecutedToolResultBeforeFailure = null;
    ollamaError = null;
    ollamaStreamError = null;
    ollamaResponseText = 'Gemma response';
    llmServerUrl = undefined;
    llmServerBearer = undefined;
    llmChatModel = 'gemma-4-e4b';
    llmError = null;
    llmStreamError = null;
    llmResponseText = 'LLM response';
    chatProvider = 'auto';
    mockTenant = {
      agenticCheckoutEnabled: true,
      businessName: 'Demo Store',
      currencyCode: 'NGN',
      merchantId: 'merchant-1',
      merchantSlug: 'demo-store',
      priceNegotiationEnabled: true,
    };
    generateTextWithChainMock.mockImplementation(generateRouteChainAttempt);
  });

  it.each([
    'How much is the Tecno Camon 30? My Kik is midnight.',
    'What would work for editing prints? My handle is midnight.',
  ])('keeps unfamiliar products out of raw recovery: %s', async (content) => {
    chatProvider = 'gemini';
    const response = await POST(
      makeRequest({
        messages: [
          { role: 'user', content: 'Old private phrase' },
          { role: 'assistant', content: 'Which one?' },
          { role: 'user', content },
        ],
      })
    );
    expect(response.status).toBe(200);
    expect(JSON.stringify(vi.mocked(generateText).mock.calls)).not.toMatch(
      /Old private phrase|midnight/
    );
  });
  it.each([
    'Hello',
    'I am still deciding',
  ])('keeps an unclassified opening local without transferring it: %s', async (content) => {
    chatProvider = 'gemini';
    if (!mockTenant) throw new Error('missing fixture');
    mockTenant.merchantId = crypto.randomUUID();
    vi.stubEnv('EKAETTE_PRIVATE_SIGNING_KEY', '');
    try {
      const response = await POST(
        makeRequest({ messages: [{ role: 'user', content }] })
      );
      expect(response.headers.has('x-baci-chat-fallback')).toBe(false);
      const text = await response.text();
      expect(text).not.toMatch(/charge|balance|payment/i);
      expect(text).toMatch(/support|contact/i);
      expect(generateText).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it.each([
    'Compare MacBook Air M2 and MacBook Air M3',
    'Compare the linen dress with the cotton shirt',
    'Compare the iPhone 13 with the Sony camera',
  ])('keeps an unbound comparison local for %s', async (content) => {
    chatProvider = 'gemini';
    if (!mockTenant) throw new Error('Missing tenant fixture');
    mockTenant.merchantId = crypto.randomUUID();
    const { generateKeyPairSync } = await import('node:crypto');
    const { privateKey } = generateKeyPairSync('ed25519');
    vi.stubEnv(
      'EKAETTE_PRIVATE_SIGNING_KEY',
      privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')
    );
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          Response.json({ action: 'compare', subject: null, priority: null })
        )
    );
    try {
      const response = await POST(
        makeRequest({ messages: [{ role: 'user', content }] })
      );
      expect(generateText).not.toHaveBeenCalled();
      expect(await response.text()).toMatch(/two.*(listing|link|product)/i);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
  it('interprets a mixed contact turn privately and passes only the decision to recovery', async () => {
    chatProvider = 'gemini';
    if (!mockTenant) throw new Error('Missing tenant fixture');
    mockTenant.merchantId = 'fceb64ff-2b81-4967-bdb3-f1211c466733';
    const { generateKeyPairSync } = await import('node:crypto');
    const { privateKey } = generateKeyPairSync('ed25519');
    vi.stubEnv(
      'EKAETTE_PRIVATE_SIGNING_KEY',
      privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')
    );
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        Response.json({
          action: 'recommend',
          subject: null,
          priority: 'camera',
        })
      )
    );
    try {
      const response = await POST(
        makeRequest({
          messages: [
            {
              role: 'user',
              content:
                'Which phone should I buy for filming? My email is qa5031@example.org.',
            },
          ],
        })
      );
      expect(response.status).toBe(200);
      expect(fetch).toHaveBeenCalledOnce();
      expect(JSON.stringify(vi.mocked(fetch).mock.calls)).toContain(
        'qa5031@example.org'
      );
      const publicCalls = JSON.stringify(vi.mocked(generateText).mock.calls);
      expect(publicCalls).toContain('camera');
      expect(publicCalls).not.toMatch(/qa5031|example.org|buy for filming/i);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
  it.each([
    'My card was charged twice',
    'What is my wallet balance?',
    'Hello',
    'My name is Ada',
    'Where is my order?',
  ])('offers an actionable handover after abstention without sending a transcript on %s', async (content) => {
    chatProvider = 'gemini';
    if (!mockTenant) throw new Error('Missing tenant fixture');
    mockTenant.merchantId = 'fceb64ff-2b81-4967-bdb3-f1211c466733';
    const { generateKeyPairSync } = await import('node:crypto');
    const { privateKey } = generateKeyPairSync('ed25519');
    vi.stubEnv(
      'EKAETTE_PRIVATE_SIGNING_KEY',
      privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')
    );
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
    );
    try {
      const response = await POST(
        makeRequest({
          messages: [{ role: 'user', content }],
        })
      );
      expect(response.headers.get('x-baci-chat-fallback')).toBeNull();
      const answer = await response.text();
      const workflow = content === 'Where is my order?';
      const receipt = response.headers.get('x-baci-shopping-state');
      const followUp = (body: unknown) => {
        const follow = makeRequest(body);
        if (receipt) follow.headers.set('x-baci-shopping-state', receipt);
        return follow;
      };
      if (workflow) {
        expect(receipt).toMatch(/^ek1/);
        await POST(
          followUp({
            messages: [
              { role: 'assistant', content: 'Please enter your order number.' },
              { role: 'user', content: 'OGB-48291' },
            ],
          })
        );
        // Only the untyped opening can be classified. The active order
        // prompt and reply must never cross the workflow boundary.
        expect(fetch).toHaveBeenCalledOnce();
        expect(
          JSON.parse(String(vi.mocked(fetch).mock.calls[0]?.[1]?.body))
        ).toEqual({
          task: 'frame',
          merchantId: mockTenant.merchantId,
          text: content,
        });
      }
      if (workflow) expect(answer).toContain('Orders');
      expect(answer).toContain('bring someone from the store');
      vi.mocked(fetch).mockResolvedValueOnce(
        Response.json({ action: 'handoff', subject: null, priority: null })
      );
      const next = await POST(
        followUp({
          messages: [
            { role: 'user', content },
            { role: 'assistant', content: answer },
            { role: 'user', content: 'I want to speak to a human agent' },
          ],
        })
      );
      expect(next.headers.get('x-baci-chat-fallback')).toBe('handoff');
      vi.mocked(fetch).mockResolvedValueOnce(
        Response.json({ action: 'conversation', subject: null, priority: null })
      );
      const declined = await POST(
        followUp({
          messages: [
            { role: 'user', content },
            { role: 'assistant', content: answer },
            {
              role: 'user',
              content: 'No thanks, I prefer to stay with the assistant.',
            },
          ],
        })
      );
      expect(declined.headers.get('x-baci-chat-fallback')).toBeNull();
      expect(fetch).toHaveBeenCalledTimes(3);
      expect(
        JSON.parse(String(vi.mocked(fetch).mock.calls.at(-1)?.[1]?.body))
      ).toEqual({
        task: 'frame',
        merchantId: mockTenant.merchantId,
        text: 'No thanks, I prefer to stay with the assistant.',
      });
      if (workflow) {
        vi.mocked(fetch).mockResolvedValueOnce(
          Response.json({ action: 'price', priority: null, subject: null })
        );
        const shopping = await POST(
          followUp({
            messages: [
              { role: 'user', content },
              { role: 'assistant', content: answer },
              { role: 'user', content: 'How much is a gaming laptop?' },
            ],
          })
        );
        expect(shopping.headers.get('x-baci-chat-catalog')).toBe('checked');
      }
      expect(generateText).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
  it.each([
    ['linen dress', ''],
    ['gaming laptop', ''],
    ['black laptop', ''],
    ['laptops', ''],
    ['camera', ''],
    ['gaming laptop', ' under ₦50,000'],
    ['MacBook Air M2', ''],
    ['Nothing Phone 2', ''],
    ['Nothing Phone 3', ''],
    ['iPhone 13 headphones', ''],
    ['iPhone 13 earphones', ''],
    ['iPhone 13 speakers', ''],
    ['iPad Pro', ''],
    ['linen dress', ' under ₦50,000'],
  ])('looks up %s%s locally using the resolved tenant', async (name, suffix) => {
    chatProvider = 'gemini';
    if (!mockTenant) throw new Error('Missing tenant fixture');
    mockTenant.merchantId = 'fceb64ff-2b81-4967-bdb3-f1211c466733';
    const { generateKeyPairSync } = await import('node:crypto');
    const { privateKey } = generateKeyPairSync('ed25519');
    vi.stubEnv(
      'EKAETTE_PRIVATE_SIGNING_KEY',
      privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')
    );
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          Response.json({ action: 'price', subject: null, priority: null })
        )
    );
    try {
      const response = await POST(
        makeRequest({
          messages: [
            { role: 'user', content: `How much is the ${name}${suffix}?` },
          ],
        })
      );
      const { handleSearchProducts } = await import('@/ai/chat-tool-handlers');
      expect(handleSearchProducts).toHaveBeenCalledWith(
        {
          query: name,
          ...(suffix ? { maxPrice: 50000 * (1 - Number.EPSILON) } : {}),
        },
        expect.objectContaining({ merchantId: mockTenant.merchantId }),
        expect.any(AbortSignal),
        'ranked-option-price'
      );
      expect(response.headers.get('x-baci-chat-catalog')).toBe('checked');
      if (name === 'linen dress' && !suffix) {
        for (const [action, content] of [
          ['stock', 'Is the black linen dress available?'],
          ['stock', 'Is the linen dress sold out in black?'],
          ['recommend', 'Recommend a black linen dress'],
          ['price', 'How much is the black linen dress?'],
        ]) {
          vi.mocked(fetch).mockResolvedValueOnce(
            Response.json({ action, priority: null, subject: null })
          );
          const ids = [
            'eeeeeeee-3333-4333-8333-333333333331',
            'eeeeeeee-3333-4333-8333-333333333332',
          ];
          vi.mocked(handleSearchProducts).mockResolvedValueOnce({
            total: 2,
            products: ids.map((id, index) => ({
              id,
              has_variants: true,
              manage_stock: true,
              slug: `dress-${index}`,
              name: index ? 'Sky Linen Dress' : 'Ocean Black Linen Dress',
              price: 25000,
              image_url: null,
              brand: null,
              category: 'Dresses',
              stock: 0,
              status: 'active',
              description: null,
            })),
          });
          catalogRpc.mockResolvedValueOnce({
            count: ids.length,
            data: ids.map((product_id, index) => ({
              id: String(index),
              product_id,
              price_override: 27000,
              stock_quantity: 1,
              attributes: { Colour: index ? 'Black' : 'Blue' },
            })),
            error: null,
          });
          const answer = await POST(
            makeRequest({ messages: [{ role: 'user', content }] })
          );
          const text = await answer.text();
          expect.soft(text, content).toContain('Sky Linen Dress');
          expect.soft(text, content).not.toContain('Ocean Black Linen Dress');
        }
        for (const [question, expected, remaining] of [
          ['Is the New Balance 550 available in size 42?', true],
          ['Is the New Balance 550 available in size 43?', false],
          ['Do you have New Balance 550 in size 42?', true],
          ['Do you have New Balance 550 in size 43?', false],
          ['Is New Balance 550 size 42 in stock?', true],
          ['Is New Balance 550 size 43 in stock?', false],
          ['Is the New Balance 550 available in black size 42?', true, 1],
          ['Is the New Balance 550 available in black size 42?', false, 0],
          ['Is the New Balance 550 available in size 42 in black?', true, 1],
          ['Is the New Balance 550 available in size 42 in black?', false, 0],
          ['Do you have New Balance 550 in black size 42?', true, 1],
          [
            'Is the New Balance 550 available in size 42 and colour black?',
            true,
            1,
          ],
          [
            'Is the New Balance 550 available in color black and size 42?',
            true,
            1,
          ],
          [
            'Is the New Balance 550 available in size 42 and colour black?',
            false,
            0,
          ],
          [
            'Is the New Balance 550 available in size 43 and colour black?',
            false,
            1,
          ],
          [
            'Is the New Balance 550 available in size 42 and colour red?',
            false,
            1,
          ],
        ] as const) {
          const id = 'eeeeeeee-3333-4333-8333-333333333334';
          vi.mocked(fetch).mockResolvedValueOnce(
            Response.json({ action: 'stock', priority: null, subject: null })
          );
          vi.mocked(handleSearchProducts).mockResolvedValueOnce({
            total: 1,
            products: [
              {
                id,
                name: 'New Balance 550',
                manage_stock: true,
                has_variants: true,
                price: 30000,
                slug: 'new-balance-550',
                image_url: null,
                brand: 'New Balance',
                category: 'Shoes',
                description: null,
                stock: 4,
                status: 'active',
              },
            ],
          });
          catalogRpc.mockResolvedValueOnce({
            count: 2,
            data: [
              {
                id: 'small',
                product_id: id,
                attributes:
                  remaining === undefined
                    ? { Size: '41' }
                    : { Size: '42', Colour: 'Blue' },
                stock_quantity: 5,
                price_override: 33000,
              },
              {
                id: 'correct',
                product_id: id,
                attributes: { Size: '42', Colour: 'Black' },
                stock_quantity: remaining ?? 1,
                price_override: 47000,
              },
            ],
            error: null,
          });
          const response = await POST(
            makeRequest({
              messages: [
                {
                  role: 'user',
                  content: question,
                },
              ],
            })
          );
          const reply = await response.text();
          expect.soft(reply, question).not.toMatch(/33,?000/);
          if (expected) expect.soft(reply, question).toMatch(/47,?000/);
          else
            expect
              .soft(reply)
              .not.toMatch(/in-stock option|47,?000|New Balance 550/);
        }
        for (const title of [
          'New Balance 550',
          'New Balance 550 Sneakers',
          'Mens New Balance 550 Trainers',
        ]) {
          vi.mocked(fetch).mockResolvedValueOnce(
            Response.json({ action: 'price', subject: null, priority: null })
          );
          vi.mocked(handleSearchProducts).mockResolvedValueOnce({
            total: 1,
            products: [
              {
                id: 'eeeeeeee-3333-4333-8333-333333333333',
                name: title,
                manage_stock: true,
                has_variants: true,
                price: 38000,
                slug: 'new-balance-550',
                image_url: null,
                brand: 'New Balance',
                category: 'Shoes',
                description: null,
                stock: 4,
                status: 'active',
              },
            ],
          });
          catalogRpc.mockResolvedValueOnce({
            count: 1,
            data: [
              {
                id: 'shoe-variant',
                product_id: 'eeeeeeee-3333-4333-8333-333333333333',
                attributes: { size: '41' },
                stock_quantity: 3,
                price_override: 42000,
              },
            ],
            error: null,
          });
          const shoes = await POST(
            makeRequest({
              messages: [
                { role: 'user', content: 'How much is the New Balance 550?' },
              ],
            })
          );
          const text = await shoes.text();
          expect(text).toContain(title);
          expect(text).toMatch(/42,?000/);
          expect(text).not.toMatch(/38,?000/);
        }
      }
      if (name === 'MacBook Air M2') {
        for (const [action, content] of [
          ['price', 'How much is the MacBook Air M2?'],
          ['stock', 'Is the MacBook Air M2 available?'],
        ]) {
          vi.mocked(fetch).mockResolvedValueOnce(
            Response.json({ action, priority: null, subject: null })
          );
          vi.mocked(handleSearchProducts).mockResolvedValueOnce({
            total: 2,
            products: ['MacBook Air M1', 'MacBook Air M2'].map(
              (name, index) => ({
                id: `eeeeeeee-3333-4333-8333-33333333333${index}`,
                has_variants: false,
                manage_stock: true,
                slug: `matching-${index}`,
                name,
                price: 500000,
                image_url: null,
                brand: 'Apple',
                category: 'Laptops',
                stock: 4,
                status: 'active',
                description: null,
              })
            ),
          });
          const answer = await POST(
            makeRequest({ messages: [{ role: 'user', content }] })
          );
          const text = await answer.text();
          expect(text).toContain('MacBook Air M2');
          expect(text).not.toContain('MacBook Air M1');
        }
        for (const [content, wrong, category, expected] of [
          [
            'Is the MacBook Air M2 available?',
            'MacBook Air M2 Sleeve',
            'Accessories',
            'Apple MacBook Air M2',
          ],
          [
            'Do you have a USB A to HDMI adapter?',
            'USB C to HDMI adapter',
            'Accessories',
            'USB A to HDMI adapter',
          ],
          [
            'Is the MacBook Air M2 available? I want it in black.',
            'MacBook Air M2 Silver',
            'Laptops',
            'MacBook Air M2 Black',
          ],
          [
            'How much is a laptop battery?',
            'Project Laptop',
            'Laptops',
            'Laptop Battery',
          ],
          [
            'How much is the Canon camera?',
            'Canon Printer',
            'Printers',
            'Canon Camera',
          ],
          [
            'Is a black laptop in stock?',
            'Black Tablet',
            'Tablets',
            'Black Laptop',
          ],
        ] as const) {
          vi.mocked(fetch).mockResolvedValueOnce(
            Response.json({ action: 'stock', priority: null, subject: null })
          );
          vi.mocked(handleSearchProducts).mockResolvedValueOnce({
            total: 2,
            products: [wrong, expected].map((name, index) => ({
              id: `eeeeeeee-3333-4333-8333-33333333333${index}`,
              has_variants: false,
              manage_stock: true,
              slug: `matching-${index}`,
              name,
              price: 500000,
              image_url: null,
              brand: null,
              category: index ? null : category,
              stock: 4,
              status: 'active',
              description: null,
            })),
          });
          const answer = await POST(
            makeRequest({ messages: [{ role: 'user', content }] })
          );
          const text = await answer.text();
          expect.soft(text, content).toContain(expected);
          expect.soft(text, content).not.toContain(wrong);
        }
      }
      if (name === 'MacBook Air M2') {
        const { appendStorefrontChatCardContext } = await import(
          '@baci/shared/storefront'
        );
        const { handleGetProductDetails } = await import(
          '@/ai/chat-tool-handlers'
        );
        const id = 'eeeeeeee-1111-4111-8111-111111111111';
        vi.mocked(fetch).mockResolvedValueOnce(
          Response.json({ action: 'stock', priority: null, subject: null })
        );
        vi.mocked(handleGetProductDetails).mockResolvedValueOnce(null);
        vi.mocked(handleSearchProducts).mockClear();
        await POST(
          makeRequest({
            messages: [
              {
                role: 'assistant',
                content: appendStorefrontChatCardContext('Your selection', [
                  [{ id, name }],
                ]),
              },
              { role: 'user', content: 'Is it available?' },
            ],
          })
        );
        expect(handleGetProductDetails).toHaveBeenCalledWith(
          { productId: id },
          expect.objectContaining({ merchantId: mockTenant.merchantId }),
          expect.any(AbortSignal),
          'throw'
        );
        expect(handleSearchProducts).not.toHaveBeenCalled();

        const secondId = 'eeeeeeee-2222-4222-8222-222222222222';
        const firstCard = { id, name, focused: true };
        const secondCard = { id: secondId, name: 'MacBook Pro M3' };
        for (const [question, items, wanted] of [
          ['Is this available?', [firstCard], id],
          ['Is it available under USD 500?', [firstCard], id],
          ['Is that available under USD 500?', [firstCard], id],
          ['How much is it in black under USD 500?', [firstCard], id],
          ['How much is the second one?', [firstCard, secondCard], secondId],
          [
            'How much is the second one under USD 500?',
            [firstCard, secondCard],
            secondId,
          ],
          [
            'Is the second one available?',
            [{ id, name }, secondCard],
            secondId,
          ],
          ['How much is the first one?', [{ id, name }, secondCard], id],
          ['How much is the second one?', [firstCard], null],
          ['How much are both?', [firstCard, secondCard], null],
          ['How much are they under USD 500?', [firstCard, secondCard], null],
          ['How much is each?', [firstCard, secondCard], null],
        ] as const) {
          const card = {
            role: 'assistant',
            content: appendStorefrontChatCardContext('Your selection', [
              [...items],
            ]),
          };
          vi.mocked(fetch).mockResolvedValueOnce(
            Response.json({ action: 'stock', priority: null, subject: null })
          );
          vi.mocked(handleGetProductDetails)
            .mockClear()
            .mockResolvedValueOnce(null);
          vi.mocked(handleSearchProducts).mockClear();
          const original = { role: 'user', content: question };
          const first = await POST(makeRequest({ messages: [card, original] }));
          if (question.includes('USD')) {
            const token = first.headers.get('x-baci-shopping-state');
            expect(token).toMatch(/^ek1/);
            const answer = makeRequest({
              messages: [
                original,
                { role: 'assistant', content: await first.text() },
                { role: 'user', content: '₦400,000' },
              ],
            });
            answer.headers.set('x-baci-shopping-state', String(token));
            await POST(answer);
          }
          if (!wanted) {
            expect
              .soft(handleGetProductDetails, question)
              .not.toHaveBeenCalled();
            expect.soft(handleSearchProducts, question).not.toHaveBeenCalled();
            continue;
          }
          expect
            .soft(handleGetProductDetails, question)
            .toHaveBeenCalledWith(
              { productId: wanted },
              expect.objectContaining({ merchantId: mockTenant.merchantId }),
              expect.any(AbortSignal),
              'throw'
            );
          expect.soft(handleSearchProducts, question).not.toHaveBeenCalled();
        }
        for (const [question, ok, correction] of [
          ['Do you have it in size 42?', true],
          ['Do you have it in size 42 under USD 500?', false, '₦47,000'],
          ['Do you have it in size 42 under USD 500?', true, 'up to ₦47,000'],
          ['Do you have it in size 42 up to USD 500?', false, 'under ₦47,000'],
          ['Do you have it in size 42 under USD 500?', true],
          ['Do you have it in black size 42?', true],
          ['Is the first one available in size 42?', true],
          ['Do you have it in size 43?', false],
          ['Do you have it in finish matte?', false],
          ['Do you have it with Width Wide?', true],
        ] as const) {
          const card = {
            role: 'assistant',
            content: appendStorefrontChatCardContext('Your choice', [
              [{ id, name: 'Walking shoes' }],
            ]),
          };
          vi.mocked(fetch).mockResolvedValueOnce(
            Response.json({ action: 'stock', priority: null, subject: null })
          );
          vi.mocked(handleGetProductDetails).mockReset().mockResolvedValueOnce({
            id,
            name: 'Walking shoes',
            has_variants: true,
            manage_stock: true,
            price: 25000,
            slug: 'shoes',
            image_url: null,
            brand: null,
            category: 'Shoes',
            description: null,
            stock: 4,
            status: 'active',
          });
          vi.mocked(handleSearchProducts).mockClear();
          catalogRpc.mockReset().mockResolvedValueOnce({
            count: 2,
            data: [
              {
                id: 'small',
                product_id: id,
                stock_quantity: 3,
                attributes: { Size: '41', Width: 'Regular', Colour: 'Blue' },
                price_override: 33000,
              },
              {
                id: 'right',
                product_id: id,
                stock_quantity: 2,
                attributes: { Size: '42', Width: 'Wide', Colour: 'Black' },
                price_override: 47000,
              },
            ],
            error: null,
          });
          const original = { role: 'user', content: question };
          let result = await POST(makeRequest({ messages: [card, original] }));
          if (question.includes('USD')) {
            const next = makeRequest({
              messages: [
                original,
                { role: 'assistant', content: await result.text() },
                { role: 'user', content: correction ?? '500 thousand' },
              ],
            });
            next.headers.set(
              'x-baci-shopping-state',
              String(result.headers.get('x-baci-shopping-state'))
            );
            result = await POST(next);
          }
          const reply = await result.text();
          expect.soft(handleGetProductDetails, question).toHaveBeenCalledOnce();
          expect.soft(handleSearchProducts, question).not.toHaveBeenCalled();
          expect.soft(reply, question).not.toMatch(/33,?000/);
          expect.soft(/47,?000/.test(reply), question).toBe(ok);
        }
        catalogRpc.mockReset();
        const selectedId = 'eeeeeeee-4444-4444-8444-444444444444';
        for (const correct of [false, true])
          for (const stock of [0, 1]) {
            const selected = { ...firstCard, variantId: selectedId };
            const card = {
              role: 'assistant',
              content: appendStorefrontChatCardContext('Your selection', [
                [selected],
              ]),
            };
            vi.mocked(fetch).mockResolvedValueOnce(
              Response.json({ action: 'stock', priority: null, subject: null })
            );
            vi.mocked(handleGetProductDetails)
              .mockReset()
              .mockResolvedValueOnce({
                id,
                name,
                has_variants: true,
                manage_stock: true,
                price: 23000,
                slug: 'laptop',
                image_url: null,
                brand: 'Apple',
                category: 'Laptops',
                description: null,
                stock: 4,
                status: 'active',
              });
            catalogRpc.mockResolvedValueOnce({
              count: 2,
              data: [
                {
                  id: 'eeeeeeee-5555-4555-8555-555555555555',
                  product_id: id,
                  attributes: { Colour: 'Gold' },
                  stock_quantity: 3,
                  price_override: 33000,
                },
                {
                  id: selectedId,
                  product_id: id,
                  attributes: { Colour: 'Silver' },
                  stock_quantity: stock,
                  price_override: 47000,
                },
              ],
              error: null,
            });
            const question = {
              role: 'user',
              content: correct
                ? 'Is it available under USD 500?'
                : 'Is it available?',
            };
            let answer = await POST(
              makeRequest({ messages: [card, question] })
            );
            if (correct) {
              const next = makeRequest({
                messages: [
                  question,
                  { role: 'assistant', content: await answer.text() },
                  { role: 'user', content: '500 thousand' },
                ],
              });
              next.headers.set(
                'x-baci-shopping-state',
                String(answer.headers.get('x-baci-shopping-state'))
              );
              answer = await POST(next);
            }
            const reply = await answer.text();
            expect.soft(reply).not.toMatch(/33,?000/);
            expect.soft(/47,?000/.test(reply)).toBe(stock === 1);
          }
      }
      if (name === 'MacBook Air M2') {
        vi.mocked(fetch).mockResolvedValueOnce(
          Response.json({ action: 'stock', priority: null, subject: null })
        );
        vi.mocked(handleSearchProducts).mockResolvedValueOnce({
          total: 1,
          products: [
            {
              id: 'silver-only',
              name: 'MacBook Air M2 Silver',
              price: 700000,
              slug: 'silver-only',
              image_url: null,
              brand: 'Apple',
              category: 'Laptops',
              description: null,
              stock: 1,
              status: 'active',
            },
          ],
        });
        const mismatch = await POST(
          makeRequest({
            messages: [
              {
                role: 'user',
                content: 'Is the MacBook Air M2 available in black?',
              },
            ],
          })
        );
        expect(await mismatch.text()).toContain(
          'couldn’t verify a matching item'
        );
      }
      expect(generateText).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
  it('resumes a general recommendation under a corrected limit without sending the raw turn to a provider', async () => {
    chatProvider = 'gemini';
    if (!mockTenant) throw Error('Missing tenant');
    mockTenant.merchantId = crypto.randomUUID();
    const { generateKeyPairSync } = await import('node:crypto');
    const { privateKey } = generateKeyPairSync('ed25519');
    vi.stubEnv(
      'EKAETTE_PRIVATE_SIGNING_KEY',
      privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')
    );
    const worker = vi.fn().mockResolvedValue(
      Response.json({
        action: 'recommend',
        subject: null,
        priority: 'performance',
      })
    );
    vi.stubGlobal('fetch', worker);
    try {
      const original = {
        role: 'user',
        content: 'Which laptop should I buy under USD 500?',
      };
      const first = await POST(makeRequest({ messages: [original] }));
      const prompt = await first.text();
      const token = first.headers.get('x-baci-shopping-state');
      expect(token).toMatch(/^ek1/);
      const request = makeRequest({
        messages: [
          original,
          { role: 'assistant', content: prompt },
          { role: 'user', content: '₦400,000' },
        ],
      });
      request.headers.set('x-baci-shopping-state', String(token));
      await POST(request);
      expect(worker).toHaveBeenCalledOnce();
      const sent = JSON.stringify(vi.mocked(generateText).mock.calls);
      expect(sent).toContain('recommend');
      expect(sent).toContain('performance');
      expect(sent).not.toContain(original.content);
      expect(sent).not.toContain('₦400,000');
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
  it('keeps a private conversation decision in chat when a visitor declines an agent', async () => {
    chatProvider = 'gemini';
    if (!mockTenant) throw new Error('Missing tenant fixture');
    mockTenant.merchantId = 'fceb64ff-2b81-4967-bdb3-f1211c466733';
    const { generateKeyPairSync } = await import('node:crypto');
    const { privateKey } = generateKeyPairSync('ed25519');
    vi.stubEnv(
      'EKAETTE_PRIVATE_SIGNING_KEY',
      privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')
    );
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        Response.json({
          action: 'conversation',
          subject: null,
          priority: null,
        })
      )
    );
    try {
      const response = await POST(
        makeRequest({
          messages: [
            { role: 'user', content: 'I prefer to stay with the assistant.' },
          ],
        })
      );
      expect(response.headers.get('x-baci-chat-fallback')).toBeNull();
      expect(generateText).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
  it.each([
    'I want to speak to a human agent',
    'I want to speak to a human agent about my refund.',
    'Please connect me to a human agent, my payment failed.',
  ])('routes an untyped human request straight to staff for %s', async (content) => {
    chatProvider = 'gemini';
    if (!mockTenant) throw new Error('Missing tenant fixture');
    mockTenant.merchantId = 'fceb64ff-2b81-4967-bdb3-f1211c466733';
    const { generateKeyPairSync } = await import('node:crypto');
    const { privateKey } = generateKeyPairSync('ed25519');
    vi.stubEnv(
      'EKAETTE_PRIVATE_SIGNING_KEY',
      privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')
    );
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          Response.json({ action: 'handoff', subject: null, priority: null })
        )
    );
    try {
      const response = await POST(
        makeRequest({
          messages: [{ role: 'user', content }],
        })
      );
      expect(response.headers.get('x-baci-chat-fallback')).toBe('handoff');
      expect(generateText).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
  it.each([
    true,
    false,
  ])('rechecks the quoted variant after a rendered card round trip with signing configured=%s', async (configured) => {
    chatProvider = 'gemini';
    if (!mockTenant) throw new Error('Missing tenant fixture');
    mockTenant.merchantId = crypto.randomUUID();
    const { chatHistoryContent } = await import(
      '@/components/storefront/ogabassey/components/chat/chat-history-content'
    );
    const { storefrontAgentUiContract } = await import(
      '@/schemas/storefront-agent-ui-contract'
    );
    const { handleSearchProducts, handleGetProductDetails } = await import(
      '@/ai/chat-tool-handlers'
    );
    const { generateKeyPairSync } = await import('node:crypto');
    const { privateKey } = generateKeyPairSync('ed25519');
    vi.stubEnv(
      'EKAETTE_PRIVATE_SIGNING_KEY',
      configured
        ? privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')
        : ''
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({ action: 'stock', subject: null, priority: null })
      )
    );
    const product = {
      id: crypto.randomUUID(),
      name: 'New Balance 550',
      manage_stock: true,
      has_variants: true,
      price: 30000,
      slug: 'new-balance-550',
      image_url: null,
      brand: 'New Balance',
      category: 'Shoes',
      description: null,
      stock: 4,
      status: 'active',
    };
    const first = {
      id: crypto.randomUUID(),
      product_id: product.id,
      attributes: { Size: '41', Width: 'Wide' },
      stock_quantity: 4,
      price_override: 33000,
    };
    const quoted = {
      ...first,
      id: crypto.randomUUID(),
      attributes: { Size: '42', Width: 'Wide' },
      stock_quantity: 1,
      price_override: 47000,
    };
    try {
      vi.mocked(handleSearchProducts)
        .mockReset()
        .mockResolvedValueOnce({ total: 1, products: [product] });
      vi.mocked(handleGetProductDetails)
        .mockReset()
        .mockResolvedValueOnce(product);
      catalogRpc
        .mockReset()
        .mockResolvedValueOnce({ count: 2, data: [first, quoted], error: null })
        .mockResolvedValueOnce({
          count: 2,
          data: [first, { ...quoted, stock_quantity: 0 }],
          error: null,
        });
      const original = {
        role: 'user',
        content: 'Is the New Balance 550 available in size 42?',
      };
      const start = makeRequest({ messages: [original] });
      start.headers.set('accept', storefrontAgentUiContract.mediaType);
      start.headers.set(storefrontAgentUiContract.productSelectionHeader, '1');
      const response = await POST(start);
      expect(response.headers.get('x-baci-chat-fallback')).toBeNull();
      const reply = storefrontAgentUiContract.responseSchema.parse(
        await response.json()
      );
      const card = reply.events[0]?.products[0];
      expect(card?.price).toBe(47000);
      expect(card?.selection?.variant_id).toBe(quoted.id);
      const previous = chatHistoryContent({
        role: 'model',
        text: reply.text,
        uiEvents: reply.events,
      });
      const next = await POST(
        makeRequest({
          messages: [
            original,
            { role: 'assistant', content: previous },
            { role: 'user', content: 'Is it still in stock?' },
          ],
        })
      );
      const answer = await next.text();
      expect(handleGetProductDetails).toHaveBeenCalledOnce();
      expect(catalogRpc).toHaveBeenCalledTimes(2);
      expect(answer).not.toMatch(/33,?000|47,?000/);
      expect(answer).toMatch(/couldn’t verify|unavailable|out of stock/i);
      expect(generateText).not.toHaveBeenCalled();
      if (!configured) expect(fetch).not.toHaveBeenCalled();

      // The same reference must also succeed when its SKU is still available.
      vi.mocked(handleGetProductDetails).mockResolvedValueOnce(product);
      catalogRpc.mockResolvedValueOnce({
        count: 2,
        data: [first, quoted],
        error: null,
      });
      const available = await POST(
        makeRequest({
          messages: [
            original,
            { role: 'assistant', content: previous },
            { role: 'user', content: 'Is it still in stock?' },
          ],
        })
      );
      const confirmed = await available.text();
      expect(confirmed).toMatch(/47,?000/);
      expect(confirmed).not.toMatch(/33,?000/);

      // A deliberate size change keeps the quoted width. A cheaper
      // sibling with a different width is not an equivalent option.
      vi.mocked(handleGetProductDetails).mockResolvedValueOnce(product);
      catalogRpc.mockResolvedValueOnce({
        count: 3,
        data: [
          {
            ...first,
            id: crypto.randomUUID(),
            attributes: { Size: '41', Width: 'Narrow' },
            price_override: 18000,
          },
          first,
          quoted,
        ],
        error: null,
      });
      const edit = await POST(
        makeRequest({
          messages: [
            original,
            { role: 'assistant', content: previous },
            { role: 'user', content: 'Do you have it in size 41?' },
          ],
        })
      );
      const changed = await edit.text();
      expect(changed).toMatch(/33,?000/);
      expect(changed).not.toMatch(/18,?000|47,?000/);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      catalogRpc.mockReset();
      vi.mocked(handleSearchProducts).mockReset();
      vi.mocked(handleGetProductDetails).mockReset();
    }
  });
  it.each([
    ['Is the iPhone 16 Wi-Fi only available?', true, 49000],
    ['Is the iPhone 16 Wi-Fi only available?', false, undefined],
    ['Is the iPhone 16 available?', true, 80000],
  ] as const)('verifies connectivity in the catalogue before quoting %s (Wi-Fi SKU in stock %s)', async (content, inStock, price) => {
    chatProvider = 'gemini';
    if (!mockTenant) throw new Error('missing tenant');
    mockTenant.merchantId = crypto.randomUUID();
    vi.stubEnv('EKAETTE_PRIVATE_SIGNING_KEY', '');
    const { handleSearchProducts } = await import('@/ai/chat-tool-handlers');
    const item = {
      id: crypto.randomUUID(),
      name: 'iPhone 16',
      slug: 'iphone-16',
      description: null,
      category: 'Phones',
      brand: 'Apple',
      status: 'active',
      manage_stock: true,
      has_variants: true,
      image_url: null,
      stock: 5,
      price: 12000,
    };
    const variant = (
      sim_type: string,
      stock_quantity: number,
      price_override: number
    ) => ({
      id: crypto.randomUUID(),
      product_id: item.id,
      attributes: { sim_type },
      stock_quantity,
      price_override,
    });
    try {
      vi.mocked(handleSearchProducts)
        .mockReset()
        .mockResolvedValue({ total: 1, products: [item] });
      catalogRpc.mockReset().mockResolvedValue({
        count: 2,
        data: [
          variant('Wi-Fi Only', inStock ? 1 : 0, 49000),
          variant('Physical SIM', 2, 80000),
        ],
        error: null,
      });
      const response = await POST(
        makeRequest({ messages: [{ role: 'user', content }] })
      );
      const text = (await response.text()).replaceAll(',', '');
      expect(catalogRpc).toHaveBeenCalled();
      expect(text).not.toContain('12000');
      if (price) expect(text).toContain(String(price));
      else expect(text).not.toMatch(/49000|80000/);
    } finally {
      vi.mocked(handleSearchProducts)
        .mockReset()
        .mockResolvedValue({ products: [], total: 0 });
      catalogRpc.mockReset();
      vi.unstubAllEnvs();
    }
  });
  it.each([
    ['How much is the linen dress please?', 2, 1, true, undefined],
    ['Do you have a linen dress, please?', 2, 1, true, undefined],
    ['linen dress price', 0, 1, true, undefined],
    ['linen dress cost please?', 0, 1, true, undefined],
    ['linen dress availability', 0, 1, false, undefined],
    ['linen dress stock', 0, 1, false, undefined],
    ['linen dress price under ₦50,000', 0, 1, true, 50000],
    ['Is the linen dress available now?', 2, 1, true, undefined],
    ['Is the linen dress in stock today?', 2, 1, true, undefined],
    ['Is the linen dress available?', 0, 1, false, undefined],
    ['Is the linen dress available?', 1, 2, false, undefined],
    ['Is the linen dress available?', 3, 2, true, undefined],
    ['How much is the linen dress under ₦50,000?', 2, 1, true, 50000],
    ['How much is the linen dress under ₦50,000?', 2, 2, false, 50000],
  ] as const)('preserves local offer constraints without an interpreter: %s %i/%i', async (content, quantity, minimum, expected, maxPrice) => {
    chatProvider = 'gemini';
    if (!mockTenant) throw new Error('Missing tenant fixture');
    mockTenant.merchantId = crypto.randomUUID();
    vi.stubEnv('EKAETTE_PRIVATE_SIGNING_KEY', '');
    const { handleSearchProducts } = await import('@/ai/chat-tool-handlers');
    try {
      vi.mocked(handleSearchProducts)
        .mockReset()
        .mockResolvedValueOnce({
          total: 1,
          products: [
            {
              id: crypto.randomUUID(),
              name: 'Sky Linen Dress',
              brand: 'Sky',
              category: 'Dresses',
              status: 'active',
              stock: quantity,
              price: 38000,
              minimum_order_quantity: minimum,
              slug: 'sky-linen-dress',
              has_variants: false,
              manage_stock: true,
              description: null,
              image_url: null,
            },
          ],
        });
      const response = await POST(
        makeRequest({ messages: [{ role: 'user', content }] })
      );
      const reply = await response.text();
      expect(handleSearchProducts).toHaveBeenCalledOnce();
      if (maxPrice)
        expect(
          vi.mocked(handleSearchProducts).mock.calls[0]?.[0]
        ).toMatchObject({ maxPrice: maxPrice * (1 - Number.EPSILON) });
      expect(reply.includes('Sky Linen Dress')).toBe(expected);
      expect(generateText).not.toHaveBeenCalled();
      expect(response.headers.get('x-baci-chat-fallback')).toBeNull();
    } finally {
      vi.unstubAllEnvs();
      vi.mocked(handleSearchProducts).mockReset();
    }
  });
  it('keeps a complete catalogue comparison when the interpreter is unconfigured', async () => {
    chatProvider = 'gemini';
    if (!mockTenant) throw new Error('Missing tenant fixture');
    mockTenant.merchantId = crypto.randomUUID();
    vi.stubEnv('EKAETTE_PRIVATE_SIGNING_KEY', '');
    try {
      const response = await POST(
        makeRequest({
          messages: [{ role: 'user', content: 'iPhone 13 vs iPhone 14' }],
        })
      );
      expect(response.headers.get('x-baci-chat-fallback')).toBeNull();
      const sent = JSON.stringify(vi.mocked(generateText).mock.calls);
      expect(sent).toContain('Candidate 1');
      expect(sent).toContain('Candidate 2');
      expect(sent).not.toContain('iPhone 13 vs iPhone 14');
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it.each([
    ['Do you have a black tee in size medium?', 'Tee', 'medium', false, null],
    [
      'Is the New Balance 550 available in size 42.5?',
      'New Balance 550',
      '42.5',
      false,
      'New Balance',
    ],
    [
      'Is the New Balance 550 available in size 42.5?',
      'New Balance 550',
      '42.5',
      false,
      null,
    ],
    ['Do you have a black tee in size medium?', 'Tee', 'medium', true, null],
  ] as const)('checks option-only attributes against a parent-only search index: %s (%s %s, incomplete %s, brand %s)', async (content, name, size, broken, brand) => {
    chatProvider = 'gemini';
    if (!mockTenant) throw new Error('Missing tenant fixture');
    mockTenant.merchantId = crypto.randomUUID();
    vi.stubEnv('EKAETTE_PRIVATE_SIGNING_KEY', '');
    const { handleSearchProducts } = await import('@/ai/chat-tool-handlers');
    const id = crypto.randomUUID();
    const parent = {
      id,
      name,
      brand,
      category: 'Apparel',
      has_variants: true,
      manage_stock: true,
      stock: 0,
      price: 20000,
      slug: 'product',
      status: 'active',
      image_url: null,
      description: null,
    };
    const sku = {
      id: crypto.randomUUID(),
      product_id: id,
      attributes: { Colour: 'Black', Size: size },
      stock_quantity: 1,
      price_override: 47000,
    };
    try {
      vi.mocked(handleSearchProducts)
        .mockReset()
        .mockImplementation(async ({ query }) => {
          const products =
            query?.trim().toLowerCase() === name.toLowerCase() ? [parent] : [];
          return { products, total: products.length };
        });
      catalogRpc.mockReset().mockResolvedValue({
        count: 2,
        data: [
          {
            ...sku,
            id: crypto.randomUUID(),
            attributes: { Colour: 'Blue', Size: '42' },
            price_override: 19000,
          },
          broken ? { ...sku, stock_quantity: 'not a quantity' } : sku,
        ],
        error: null,
      });
      const response = await POST(
        makeRequest({ messages: [{ role: 'user', content }] })
      );
      const answer = await response.text();
      const calls = vi.mocked(handleSearchProducts).mock.calls;
      expect(
        calls.some(
          ([params, store, signal, source]) =>
            params.query?.toLowerCase() === name.toLowerCase() &&
            store?.merchantId === mockTenant?.merchantId &&
            signal instanceof AbortSignal &&
            source === 'ranked-option-price'
        )
      ).toBe(true);
      expect(answer).not.toMatch(/19,?000/);
      if (broken) {
        expect(response.headers.get('x-baci-chat-fallback')).toBe(
          'catalog_unavailable'
        );
        expect(response.headers.get('x-baci-chat-catalog')).toBeNull();
      } else {
        expect(answer).toMatch(/47,?000/);
        expect(response.headers.get('x-baci-chat-catalog')).toBe('checked');
      }
    } finally {
      vi.unstubAllEnvs();
      vi.mocked(handleSearchProducts).mockReset();
      catalogRpc.mockReset();
    }
  });
  it('keeps staff reachable through the store when there is no classifier or outage', async () => {
    chatProvider = 'gemini';
    if (!mockTenant) throw new Error('missing fixture');
    mockTenant.merchantId = crypto.randomUUID();
    vi.stubEnv('EKAETTE_PRIVATE_SIGNING_KEY', '');
    try {
      const response = await POST(
        makeRequest({
          messages: [
            { role: 'user', content: 'I want to speak to a human agent' },
          ],
        })
      );
      expect(response.headers.get('x-baci-chat-fallback')).toBeNull();
      expect(await response.text()).toMatch(/contact page/i);
      expect(generateText).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it('preserves handover when the primary fails on a store with no private signing configuration', async () => {
    chatProvider = 'llm';
    llmServerUrl = TEST_LLM_SERVER_URL;
    llmServerBearer = TEST_LLM_SERVER_BEARER;
    llmError = new Error('LLM upstream unavailable');
    if (!mockTenant) throw new Error('missing fixture');
    mockTenant.merchantId = crypto.randomUUID();
    vi.stubEnv('EKAETTE_PRIVATE_SIGNING_KEY', '');
    try {
      const response = await POST(
        makeRequest({
          messages: [
            { role: 'user', content: 'I want to speak to a human agent' },
          ],
        })
      );
      expect(response.headers.get('x-baci-chat-fallback')).toBe('handoff');
      const fallback = await response.text();
      expect(fallback).not.toMatch(/connect you|connecting/i);
      expect(fallback).toMatch(/contact page/i);
      expect(generateText).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it.each([
    [
      'iPhone 13',
      'iPhone 13',
      '₦400,000',
      400000 * (1 - Number.EPSILON),
      'under USD 500',
    ],
    [
      'iPhone 13',
      'iPhone 13',
      '1 million',
      1000000 * (1 - Number.EPSILON),
      'under USD 500',
    ],
    [
      'linen dress',
      'linen dress',
      '₦400,000',
      400000 * (1 - Number.EPSILON),
      'under USD 500',
    ],
    [
      'linen dress',
      'linen dress',
      '500 thousand',
      500000 * (1 - Number.EPSILON),
      'under USD 500',
    ],
    [
      'cotton shirts',
      'cotton shirts',
      '₦25,000',
      25000,
      'between 10000 and 20000',
    ],
    [
      'cotton shirts size M',
      'cotton shirts size M',
      '₦25,000',
      25000,
      'between ₦10k and ₦20k',
    ],
    ['cotton shirts', 'cotton shirts', '₦25,000', 25000, 'budget 10k to 20k'],
  ] as const)('resumes the attested %s lookup after the shopper corrects the spending limit', async (name, query, reply, maxPrice, initialLimit) => {
    chatProvider = 'gemini';
    const original = {
      role: 'user',
      content: `How much is the ${name} ${initialLimit}?`,
    };
    const response = await POST(makeRequest({ messages: [original] }));
    const prompt = await response.text();
    expect(prompt).toMatch(/budget|limit|NGN/i);
    expect(generateText).not.toHaveBeenCalled();
    const token = response.headers.get('x-baci-shopping-state');
    expect(token).toMatch(/^ek1/);
    const { handleSearchProducts } = await import('@/ai/chat-tool-handlers');
    const correct = (content: string) => {
      const request = makeRequest({
        messages: [
          { ...original, content },
          { role: 'assistant', content: prompt },
          { role: 'user', content: reply },
        ],
      });
      request.headers.set('x-baci-shopping-state', String(token));
      return POST(request);
    };
    await correct('How much is a different item?');
    expect(handleSearchProducts).not.toHaveBeenCalled();
    const answer = await correct(original.content);
    expect(answer.headers.get('x-baci-chat-catalog')).toBe('checked');
    expect(handleSearchProducts).toHaveBeenCalledWith(
      { query, maxPrice },
      expect.objectContaining({ merchantId: mockTenant?.merchantId }),
      expect.any(AbortSignal),
      'ranked-option-price'
    );
    expect(generateText).not.toHaveBeenCalled();
  });
  it.each([
    'I want to speak to a human agent',
    'I want to speak to a human agent about a charge under ₦50,000.',
    'iPhone 13. I was debited less than ₦50,000.',
  ])('retains the human route during a private worker outage for %s', async (content) => {
    chatProvider = 'gemini';
    if (!mockTenant) throw new Error('Missing tenant fixture');
    mockTenant.merchantId = 'fceb64ff-2b81-4967-bdb3-f1211c466733';
    const { generateKeyPairSync } = await import('node:crypto');
    const { privateKey } = generateKeyPairSync('ed25519');
    vi.stubEnv(
      'EKAETTE_PRIVATE_SIGNING_KEY',
      privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')
    );
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
    try {
      const response = await POST(
        makeRequest({
          messages: [{ role: 'user', content }],
        })
      );
      expect(response.headers.get('x-baci-chat-fallback')).toBe('handoff');
      const fallback = await response.text();
      expect(fallback).not.toMatch(/connect you|connecting/i);
      expect(fallback).toMatch(/contact page/i);
      expect(generateText).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
  it.each([
    'My card was charged twice',
    'My card was charged twice for an iPhone 13',
    'What is my wallet balance?',
    'What are your opening hours?',
    'Where is my order?',
  ])('keeps store service requests answerable during recovery: %s', async (content) => {
    chatProvider = 'gemini';
    const response = await POST(
      makeRequest({ messages: [{ role: 'user', content }] })
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toMatch(/store|order|support|contact/i);
    expect(generateText).not.toHaveBeenCalled();
  });
  it('keeps the current shopper message and history out of generic shopping recovery on interpreter outage', async () => {
    vi.stubEnv('EKAETTE_PRIVATE_SIGNING_KEY', 'invalid-signing-key');
    try {
      chatProvider = 'gemini';
      const response = await POST(
        makeRequest({
          messages: [
            { role: 'user', content: 'Previous identity 4922' },
            { role: 'assistant', content: 'Which product interests you?' },
            {
              role: 'user',
              content: "Which phone should I buy, my kik's midnight.",
            },
          ],
        })
      );
      expect(response.status).toBe(200);
      expect(JSON.stringify(vi.mocked(generateText).mock.calls)).not.toMatch(
        /midnight|4922/
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it.each([
    '',
    'invalid',
  ])('never discloses earlier shopping turns to generic recovery, key=%s', async (key) => {
    vi.stubEnv('EKAETTE_PRIVATE_SIGNING_KEY', key);
    try {
      chatProvider = 'gemini';
      const response = await POST(
        makeRequest({
          messages: [
            {
              role: 'user',
              content: 'Which phone should I buy? My Kik is midnight.',
            },
            { role: 'assistant', content: 'Do you have a shortlist?' },
            { role: 'user', content: 'Which would you recommend?' },
          ],
        })
      );
      expect(response.status).toBe(200);
      expect(JSON.stringify(vi.mocked(generateText).mock.calls)).not.toContain(
        'midnight'
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it.each([
    'llm',
    'ollama',
  ] as const)('retains only the active checkout on %s, including field corrections', async (mode) => {
    chatProvider = mode;
    llmServerUrl = TEST_LLM_SERVER_URL;
    llmServerBearer = TEST_LLM_SERVER_BEARER;
    ollamaBaseUrl = 'https://ollama.example.com';
    vi.stubGlobal('fetch', vi.fn());
    try {
      const response = await POST(
        makeRequest({
          messages: [
            { role: 'user', content: 'My email is gone@example.invalid' },
            { role: 'assistant', content: 'That request is complete.' },
            { role: 'user', content: 'I want to checkout the canvas bag.' },
            { role: 'assistant', content: 'Please give your full name.' },
            { role: 'user', content: 'Test Buyer' },
            {
              role: 'assistant',
              content: 'Please confirm your delivery address?',
            },
            { role: 'user', content: '17 Example Lane' },
            { role: 'user', content: 'Correction, 19 Example Lane' },
          ],
        })
      );
      expect(response.status).toBe(200);
      const sent = JSON.stringify(
        mode === 'llm'
          ? vi.mocked(createLlmChatResponse).mock.calls[0]?.[0].messages
          : vi.mocked(createOllamaAgenticChatResponse).mock.calls[0]?.[0]
              .messages
      );
      expect(sent).toContain('confirm your delivery address');
      expect(sent).toContain('canvas bag');
      expect(sent).toContain('Test Buyer');
      expect(sent).toContain('17 Example Lane');
      expect(sent).toContain('19 Example Lane');
      expect(sent).not.toContain('gone@example.invalid');
      expect(generateText).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it.each([
    ['Does the iPhone 13 support NFC?', 'nfc', undefined],
    ['Does the iPhone 13 support NFC under USD 500?', 'nfc', '₦400,000'],
    [
      'Does the iPhone 13 charge on a wireless pad?',
      'wireless_charging',
      undefined,
    ],
    [
      'Does the iPhone 13 support this particular connection?',
      undefined,
      undefined,
    ],
  ] as const)('keeps a validated feature or asks rather than guessing: %s', async (content, topic, correction) => {
    chatProvider = 'gemini';
    if (!mockTenant) throw new Error('Missing tenant fixture');
    mockTenant.merchantId = crypto.randomUUID();
    const { generateKeyPairSync } = await import('node:crypto');
    const { privateKey } = generateKeyPairSync('ed25519');
    vi.stubEnv(
      'EKAETTE_PRIVATE_SIGNING_KEY',
      privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')
    );
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        Response.json({
          action: 'technical',
          priority: null,
          subject: null,
          topic,
        })
      )
    );
    try {
      const original = { role: 'user', content };
      let result = await POST(makeRequest({ messages: [original] }));
      if (correction) {
        const receipt = result.headers.get('x-baci-shopping-state');
        expect(receipt).toMatch(/^ek1/);
        const continuation = makeRequest({
          messages: [
            original,
            { role: 'assistant', content: await result.text() },
            { role: 'user', content: correction },
          ],
        });
        continuation.headers.set('x-baci-shopping-state', String(receipt));
        result = await POST(continuation);
        expect(
          JSON.stringify(vi.mocked(generateText).mock.calls)
        ).not.toContain(correction);
      }
      expect(result.status).toBe(200);
      if (!topic) {
        expect(generateText).not.toHaveBeenCalled();
        expect(await result.text()).toContain('Which feature');
      } else {
        const sent = JSON.stringify(vi.mocked(generateText).mock.calls);
        expect(sent).toContain(topic);
        expect(sent).not.toContain(content);
      }
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
  it('keeps just the preceding card reference through consecutive checkout fields', async () => {
    chatProvider = 'llm';
    llmServerUrl = TEST_LLM_SERVER_URL;
    llmServerBearer = TEST_LLM_SERVER_BEARER;
    const { appendStorefrontChatCardContext } = await import(
      '@baci/shared/storefront'
    );
    const selected = {
      id: crypto.randomUUID(),
      name: 'Travel bag',
      variantId: crypto.randomUUID(),
      focused: true,
    };
    const old = crypto.randomUUID();
    const messages = [
      { role: 'assistant', content: 'Please enter your order number.' },
      { role: 'user', content: 'OLD-4421' },
      {
        role: 'assistant',
        content: appendStorefrontChatCardContext('Done', [
          [{ id: old, name: 'Old purchase' }],
        ]),
      },
      { role: 'user', content: 'Show me bags' },
      {
        role: 'assistant',
        content: appendStorefrontChatCardContext('Personal aside', [
          [selected],
        ]),
      },
      { role: 'user', content: 'Add it to my cart' },
      { role: 'assistant', content: 'Please enter your full name.' },
      { role: 'user', content: 'QA Tester' },
      { role: 'assistant', content: 'Please enter your delivery address.' },
      { role: 'user', content: 'QA Street' },
    ];
    await POST(makeRequest({ messages }));
    const sent = JSON.stringify(
      vi.mocked(createLlmChatResponse).mock.calls[0]?.[0].messages
    );
    expect(sent).toContain('Add it to my cart');
    expect(sent).toContain(selected.id);
    expect(sent).toContain(selected.variantId);
    expect(sent).not.toContain(old);
    expect(sent).not.toMatch(/Personal aside|OLD-4421/);
    expect(generateText).not.toHaveBeenCalled();
  });
  it('retains a pending order prompt through the next contact request on the authorized primary', async () => {
    chatProvider = 'llm';
    llmServerUrl = TEST_LLM_SERVER_URL;
    llmServerBearer = TEST_LLM_SERVER_BEARER;
    const messages = [
      { role: 'user', content: 'Cancel my order' },
      { role: 'assistant', content: 'Please enter your order number.' },
      { role: 'user', content: 'OGB-48291' },
    ];
    await POST(makeRequest({ messages }));
    await POST(
      makeRequest({
        messages: [
          ...messages,
          { role: 'assistant', content: 'Please confirm your email address.' },
          { role: 'user', content: 'buyer@example.invalid' },
        ],
      })
    );
    const calls = vi.mocked(createLlmChatResponse).mock.calls;
    expect(calls).toHaveLength(2);
    for (const [request] of calls) {
      const prompt = JSON.stringify(request.messages);
      expect(prompt).toContain('Cancel my order');
      expect(prompt).toContain('Please enter your order number.');
      expect(prompt).toContain('OGB-48291');
    }
    expect(generateText).not.toHaveBeenCalled();
  });
  it('ends private disclosure on every later primary conversation turn', async () => {
    llmServerUrl = TEST_LLM_SERVER_URL;
    llmServerBearer = TEST_LLM_SERVER_BEARER;
    const result = await POST(
      makeRequest({
        messages: [
          {
            role: 'user',
            content:
              'Which phone for filming? My email is qa5031@example.invalid.',
          },
          {
            role: 'assistant',
            content: 'Let me check qa5031@example.invalid.',
          },
          { role: 'user', content: 'Hello' },
        ],
      })
    );
    expect(result.ok).toBe(true);
    const sent = JSON.stringify(
      vi.mocked(createLlmChatResponse).mock.calls[0]?.[0].messages
    );
    expect(sent).toContain('Hello');
    expect(sent).not.toContain('qa5031');
  });
  it('preserves the actual workload on the authorized primary during an interpreter outage', async () => {
    vi.stubEnv('EKAETTE_PRIVATE_SIGNING_KEY', 'invalid');
    try {
      llmServerUrl = TEST_LLM_SERVER_URL;
      llmServerBearer = TEST_LLM_SERVER_BEARER;
      await POST(
        makeRequest({
          messages: [{ role: 'user', content: 'I need a laptop for AutoCAD' }],
        })
      );
      expect(
        JSON.stringify(
          vi.mocked(createLlmChatResponse).mock.calls[0]?.[0].messages
        )
      ).toContain('AutoCAD');
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it('returns 429 when rate limited', async () => {
    // Arrange
    rateLimitAllowed = false;
    rateLimitResetIn = 45;

    // Act
    const response = await POST(
      makeRequest({
        messages: [{ role: 'user', content: 'Hi' }],
      })
    );
    const json = await response.json();

    // Assert
    expect(response.status).toBe(429);
    expect(json.error).toBe('Too many requests');
    expect(json.resetIn).toBe(45);
  });

  it('returns 400 for invalid JSON', async () => {
    // Act
    const response = await POST(makeInvalidJsonRequest());
    const json = await response.json();

    // Assert
    expect(response.status).toBe(400);
    expect(json.error).toBe('Invalid JSON');
  });

  it('returns 400 for missing messages', async () => {
    // Act
    const response = await POST(makeRequest({}));
    const json = await response.json();

    // Assert
    expect(response.status).toBe(400);
    expect(json.error).toBe('Invalid input');
  });

  it('returns 400 for empty messages array', async () => {
    // Act
    const response = await POST(makeRequest({ messages: [] }));
    const json = await response.json();

    // Assert
    expect(response.status).toBe(400);
    expect(json.error).toBe('Invalid input');
  });

  it('returns 400 for an invalid browser session id', async () => {
    // Act
    const response = await POST(
      makeRequest({
        sessionId: 'bad session',
        messages: [{ role: 'user', content: 'Hi' }],
      })
    );
    const json = await response.json();

    // Assert
    expect(response.status).toBe(400);
    expect(json.error).toBe('Invalid input');
  });

  it('returns 200 with text/plain response on success', async () => {
    // Act
    const response = await POST(
      makeRequest({
        messages: [{ role: 'user', content: 'Show me phones' }],
      })
    );

    // Assert
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe(
      'text/plain; charset=utf-8'
    );
    expect(response.headers.get('x-baci-santa-merchant-slug')).toBe(
      'demo-store'
    );
    const text = await response.text();
    expect(text).toBe('AI response');
  });

  it('returns 503 when no configured tenant resolves', async () => {
    mockTenant = null;

    const response = await POST(
      makeRequest({
        messages: [{ role: 'user', content: 'Show me phones' }],
      })
    );

    expect(response.status).toBe(503);
  });

  it('returns 503 when tenant resolution never settles', async () => {
    vi.useFakeTimers();
    try {
      const { resolveAgenticChatTenant } = await import(
        '@/lib/agentic/agentic-chat-tenant'
      );
      vi.mocked(resolveAgenticChatTenant).mockReturnValueOnce(
        new Promise(() => {})
      );
      const pending = POST(
        makeRequest({
          messages: [{ role: 'user', content: 'Show me phones' }],
        })
      );
      await vi.advanceTimersByTimeAsync(60_000);
      const response = await pending;

      expect(response.status).toBe(503);
    } finally {
      vi.useRealTimers();
    }
  });

  it('uses VPS Gemma through Ollama when configured', async () => {
    // Arrange
    ollamaBaseUrl = 'https://ollama.example.com';

    // Act
    const response = await POST(
      makeRequest({
        messages: [{ role: 'user', content: 'Show me phones' }],
      })
    );

    // Assert
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('Gemma response');
    expect(createOllamaAgenticChatResponse).toHaveBeenCalledWith(
      expect.objectContaining({
        baseUrl: 'https://ollama.example.com',
        model: 'gemma4:e4b',
        tools: expect.arrayContaining([
          expect.objectContaining({
            function: expect.objectContaining({ name: 'searchProducts' }),
          }),
          expect.objectContaining({
            function: expect.objectContaining({ name: 'createVirtualAccount' }),
          }),
        ]),
        executeToolCall: expect.any(Function),
        messages: expect.arrayContaining([
          expect.objectContaining({
            role: 'system',
            content: expect.stringContaining('VPS-hosted gemma4:e4b'),
          }),
          expect.objectContaining({
            role: 'system',
            content: expect.stringContaining('commerce tools'),
          }),
          expect.objectContaining({
            role: 'user',
            content: 'Show me phones',
          }),
        ]),
      })
    );
    expect(generateText).not.toHaveBeenCalled();
  });

  it('uses Gemini directly when configured to skip self-hosted providers', async () => {
    // Arrange
    chatProvider = 'gemini';
    llmServerUrl = TEST_LLM_SERVER_URL;
    llmServerBearer = TEST_LLM_SERVER_BEARER;
    ollamaBaseUrl = 'https://ollama.example.com';

    // Act
    const response = await POST(
      makeRequest({
        messages: [{ role: 'user', content: 'Show me phones' }],
      })
    );

    // Assert
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('AI response');
    expect(createLlmChatResponse).not.toHaveBeenCalled();
    expect(createOllamaAgenticChatResponse).not.toHaveBeenCalled();
    expect(generateText).toHaveBeenCalledOnce();
  });

  it('falls back to Gemini when the Ollama request fails', async () => {
    // Arrange
    ollamaBaseUrl = 'https://ollama.example.com';
    ollamaError = new Error('Ollama unavailable');
    const warnSpy = vi
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);

    // Act
    const response = await POST(
      makeRequest({
        messages: [{ role: 'user', content: 'Show me phones' }],
      })
    );
    const text = await response.text();

    // Assert
    expect(response.status).toBe(200);
    expect(text).toBe('AI response');
    expect(createOllamaAgenticChatResponse).toHaveBeenCalledOnce();
    const ollamaTimeoutMs = vi.mocked(createOllamaAgenticChatResponse).mock
      .calls[0]?.[0]?.timeoutMs;
    // The Ollama stage holds back one chain attempt for the Gemini fallback
    // instead of spending the whole remaining route budget.
    expect(ollamaTimeoutMs).toBeLessThanOrEqual(35_000);
    expect(ollamaTimeoutMs).toBeGreaterThan(34_000);
    expect(generateText).toHaveBeenCalledOnce();
    expect(warnSpy).toHaveBeenCalledWith(
      '[Agentic Chat] Ollama request failed; falling back to Gemini:',
      'Ollama unavailable'
    );
  });

  it('returns a static fallback when Ollama fails after a side-effecting tool executes', async () => {
    // Arrange
    ollamaBaseUrl = 'https://ollama.example.com';
    ollamaExecutedToolNameBeforeFailure = 'createVirtualAccount';
    ollamaExecutedToolResultBeforeFailure = JSON.stringify({
      success: false,
      orderId: 'order-1',
    });
    ollamaError = new Error('Chat returned an empty completion');
    const warnSpy = vi
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);

    // Act
    const response = await POST(
      makeRequest({
        messages: [{ role: 'user', content: 'Create payment account' }],
      })
    );
    const text = await response.text();

    // Assert
    expect(response.status).toBe(200);
    expect(response.headers.get('x-baci-chat-fallback')).toBe('static');
    expect(text).toBe(CUSTOMER_CHAT_FALLBACK_TEXT);
    expect(createOllamaAgenticChatResponse).toHaveBeenCalledOnce();
    expect(generateText).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(
      '[Agentic Chat] Ollama request failed after executing commerce tools; returning static fallback:',
      'Chat returned an empty completion'
    );
  });

  it('returns a static fallback when Ollama creates a virtual account without an order id', async () => {
    // Arrange
    ollamaBaseUrl = 'https://ollama.example.com';
    ollamaExecutedToolNameBeforeFailure = 'createVirtualAccount';
    ollamaExecutedToolResultBeforeFailure = JSON.stringify({
      success: true,
      accountNumber: '1234567890',
    });
    ollamaError = new Error('Chat returned an empty completion');
    const warnSpy = vi
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);

    // Act
    const response = await POST(
      makeRequest({
        messages: [{ role: 'user', content: 'Create payment account' }],
      })
    );
    const text = await response.text();

    // Assert
    expect(response.status).toBe(200);
    expect(response.headers.get('x-baci-chat-fallback')).toBe('static');
    expect(text).toBe(CUSTOMER_CHAT_FALLBACK_TEXT);
    expect(createOllamaAgenticChatResponse).toHaveBeenCalledOnce();
    expect(generateText).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(
      '[Agentic Chat] Ollama request failed after executing commerce tools; returning static fallback:',
      'Chat returned an empty completion'
    );
  });

  it('returns a static fallback when Ollama fails after canceling an order', async () => {
    // Arrange
    ollamaBaseUrl = 'https://ollama.example.com';
    ollamaExecutedToolNameBeforeFailure = 'cancelOrder';
    ollamaExecutedToolResultBeforeFailure = JSON.stringify({
      success: true,
      status: 'cancelled',
      orderId: 'order-1',
    });
    ollamaError = new Error('Chat returned an empty completion');
    const warnSpy = vi
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);

    // Act
    const response = await POST(
      makeRequest({
        messages: [{ role: 'user', content: 'Cancel my order' }],
      })
    );
    const text = await response.text();

    // Assert
    expect(response.status).toBe(200);
    expect(response.headers.get('x-baci-chat-fallback')).toBe('static');
    expect(text).toBe(CUSTOMER_CHAT_FALLBACK_TEXT);
    expect(createOllamaAgenticChatResponse).toHaveBeenCalledOnce();
    expect(generateText).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(
      '[Agentic Chat] Ollama request failed after executing commerce tools; returning static fallback:',
      'Chat returned an empty completion'
    );
  });

  it('routes to account support when cancelOrder did not mutate the order', async () => {
    // Arrange
    ollamaBaseUrl = 'https://ollama.example.com';
    ollamaExecutedToolNameBeforeFailure = 'cancelOrder';
    ollamaExecutedToolResultBeforeFailure = JSON.stringify({
      success: false,
      status: 'not_cancellable',
      orderId: 'order-1',
    });
    ollamaError = new Error('Chat returned an empty completion');
    const warnSpy = vi
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);

    // Act
    const response = await POST(
      makeRequest({
        messages: [{ role: 'user', content: 'Cancel my order' }],
      })
    );
    const text = await response.text();

    // Assert
    expect(response.status).toBe(200);
    expect(text).toContain('Orders');
    expect(response.headers.get('x-baci-chat-fallback')).toBe('handoff');
    expect(createOllamaAgenticChatResponse).toHaveBeenCalledOnce();
    expect(generateText).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(
      '[Agentic Chat] Ollama request failed; falling back to Gemini:',
      'Chat returned an empty completion'
    );
  });

  it('routes to account support when a side-effecting Ollama tool only returned a validation error', async () => {
    // Arrange
    ollamaBaseUrl = 'https://ollama.example.com';
    ollamaExecutedToolNameBeforeFailure = 'createVirtualAccount';
    ollamaExecutedToolResultBeforeFailure = JSON.stringify({
      error: 'Invalid tool arguments',
    });
    ollamaError = new Error('Chat returned an empty completion');
    const warnSpy = vi
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);

    // Act
    const response = await POST(
      makeRequest({
        messages: [{ role: 'user', content: 'Create payment account' }],
      })
    );
    const text = await response.text();

    // Assert
    expect(response.status).toBe(200);
    expect(text).toContain('Orders');
    expect(response.headers.get('x-baci-chat-fallback')).toBe('handoff');
    expect(createOllamaAgenticChatResponse).toHaveBeenCalledOnce();
    expect(generateText).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(
      '[Agentic Chat] Ollama request failed; falling back to Gemini:',
      'Chat returned an empty completion'
    );
  });

  it('still falls back to Gemini when Ollama fails after a read-only tool executes', async () => {
    // Arrange
    ollamaBaseUrl = 'https://ollama.example.com';
    ollamaExecutedToolNameBeforeFailure = 'searchProducts';
    ollamaError = new Error('Ollama unavailable after search');
    const warnSpy = vi
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);

    // Act
    const response = await POST(
      makeRequest({
        messages: [{ role: 'user', content: 'Show me phones' }],
      })
    );
    const text = await response.text();

    // Assert
    expect(response.status).toBe(200);
    expect(text).toBe('AI response');
    expect(createOllamaAgenticChatResponse).toHaveBeenCalledOnce();
    expect(generateText).toHaveBeenCalledOnce();
    expect(warnSpy).toHaveBeenCalledWith(
      '[Agentic Chat] Ollama request failed; falling back to Gemini:',
      'Ollama unavailable after search'
    );
  });

  it('returns a static chat fallback when Ollama and Gemini are unavailable', async () => {
    // Arrange
    ollamaBaseUrl = 'https://ollama.example.com';
    ollamaError = new Error('Ollama chat request timed out');
    generateTextError = new Error('Gemini quota exhausted');
    const warnSpy = vi
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);
    const errorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);

    // Act
    const response = await POST(
      makeRequest({
        messages: [{ role: 'user', content: 'Show me phones' }],
      })
    );
    const text = await response.text();

    // Assert
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe(
      'text/plain; charset=utf-8'
    );
    expect(response.headers.get('x-baci-chat-fallback')).toBe('static');
    expect(text).toBe(CUSTOMER_CHAT_FALLBACK_TEXT);
    expect(createOllamaAgenticChatResponse).toHaveBeenCalledOnce();
    expect(generateText).toHaveBeenCalledOnce();
    expect(warnSpy).toHaveBeenCalledWith(
      '[Agentic Chat] Ollama request failed; falling back to Gemini:',
      'Ollama chat request timed out'
    );
    expect(errorSpy).toHaveBeenCalledWith(
      '[Agentic Chat] Cloud provider fallback failed; returning static response:',
      'Gemini quota exhausted'
    );
  });

  it('does not fall back to Gemini when Ollama config resolution fails', async () => {
    // Arrange
    ollamaBaseUrl = 'https://ollama.example.com';
    vi.mocked(getAiChatModel).mockImplementationOnce(() => {
      throw new Error('Invalid Ollama model config');
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    // Act
    const response = await POST(
      makeRequest({
        messages: [{ role: 'user', content: 'Show me phones' }],
      })
    );
    const json = await response.json();

    // Assert
    expect(response.status).toBe(500);
    expect(json.error).toBe('Internal server error');
    expect(createOllamaAgenticChatResponse).not.toHaveBeenCalled();
    expect(generateText).not.toHaveBeenCalled();
  });

  it('does not fall back to Gemini when the client aborts the Ollama request', async () => {
    // Arrange
    ollamaBaseUrl = 'https://ollama.example.com';
    ollamaError = new Error('Ollama chat request aborted');
    const warnSpy = vi
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);

    // Act
    const response = await POST(
      makeAbortedRequest({
        messages: [{ role: 'user', content: 'Show me phones' }],
      })
    );
    const json = await response.json();

    // Assert
    expect(response.status).toBe(499);
    expect(json.error).toBe('Client Closed Request');
    expect(createOllamaAgenticChatResponse).toHaveBeenCalledOnce();
    expect(generateText).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('falls back to Gemini when Ollama raises an internal AbortError', async () => {
    // Arrange
    ollamaBaseUrl = 'https://ollama.example.com';
    ollamaError = new Error('Ollama upstream timed out');
    ollamaError.name = 'AbortError';
    const warnSpy = vi
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);

    // Act
    const response = await POST(
      makeRequest({
        messages: [{ role: 'user', content: 'Show me phones' }],
      })
    );
    const text = await response.text();

    // Assert
    expect(response.status).toBe(200);
    expect(text).toBe('AI response');
    expect(createOllamaAgenticChatResponse).toHaveBeenCalledOnce();
    expect(generateText).toHaveBeenCalledOnce();
    expect(warnSpy).toHaveBeenCalledWith(
      '[Agentic Chat] Ollama request failed; falling back to Gemini:',
      'Ollama upstream timed out'
    );
  });

  it('falls back to Gemini when the Ollama stream fails before completion', async () => {
    // Arrange
    ollamaBaseUrl = 'https://ollama.example.com';
    ollamaStreamError = new Error(
      'Invalid Ollama chat chunk JSON: Unexpected end of JSON input; payloadLength=42'
    );
    const warnSpy = vi
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);

    // Act
    const response = await POST(
      makeRequest({
        messages: [{ role: 'user', content: 'Show me phones' }],
      })
    );
    const text = await response.text();

    // Assert
    expect(response.status).toBe(200);
    expect(text).toBe('AI response');
    expect(createOllamaAgenticChatResponse).toHaveBeenCalledOnce();
    expect(generateText).toHaveBeenCalledOnce();
    expect(warnSpy).toHaveBeenCalledWith(
      '[Agentic Chat] Ollama request failed; falling back to Gemini:',
      'Invalid Ollama chat chunk JSON: Unexpected end of JSON input; payloadLength=42'
    );
  });

  it('falls back to Gemini when Ollama returns an empty completion', async () => {
    // Arrange
    ollamaBaseUrl = 'https://ollama.example.com';
    ollamaResponseText = '   ';
    const warnSpy = vi
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);

    // Act
    const response = await POST(
      makeRequest({
        messages: [{ role: 'user', content: 'Show me phones' }],
      })
    );
    const text = await response.text();

    // Assert
    expect(response.status).toBe(200);
    expect(text).toBe('AI response');
    expect(createOllamaAgenticChatResponse).toHaveBeenCalledOnce();
    expect(generateText).toHaveBeenCalledOnce();
    expect(warnSpy).toHaveBeenCalledWith(
      '[Agentic Chat] Ollama request failed; falling back to Gemini:',
      'Chat returned an empty completion'
    );
  });

  it('forwards Ollama Basic Auth when configured', async () => {
    // Arrange
    ollamaBaseUrl = 'https://ollama.example.com';
    ollamaBasicAuth = 'user:password';

    // Act
    const response = await POST(
      makeRequest({
        messages: [{ role: 'user', content: 'Show me phones' }],
      })
    );

    // Assert
    expect(response.status).toBe(200);
    expect(createOllamaAgenticChatResponse).toHaveBeenCalledWith(
      expect.objectContaining({
        basicAuth: 'user:password',
      })
    );
  });

  it('sanitizes user messages', async () => {
    // Act
    await POST(
      makeRequest({
        messages: [
          { role: 'user', content: '<img onerror=alert(1)>' },
          { role: 'assistant', content: 'Hello!' },
        ],
      })
    );

    // Assert
    expect(sanitizeHtml).toHaveBeenCalledWith('<img onerror=alert(1)>');
    expect(sanitizeHtml).not.toHaveBeenCalledWith('Hello!');
  });

  it('limits generic shopping recovery to the three read-only catalog tools', async () => {
    // Act
    await POST(
      makeRequest({
        messages: [{ role: 'user', content: 'Find a laptop' }],
      })
    );

    // Assert
    expect(generateText).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'mock-model',
        system: expect.stringContaining(
          'intelligent shopping assistant for the configured storefront'
        ),
        tools: expect.objectContaining({
          searchProducts: expect.objectContaining({
            description:
              'Search products Include a product or category. If only a budget is known, ask which product the shopper needs.',
          }),
          getProductDetails: expect.objectContaining({
            description: 'Get product details',
          }),
          getRecommendations: expect.objectContaining({
            description: 'Get recommendations',
          }),
        }),
      })
    );
    expect(
      Object.keys(vi.mocked(generateText).mock.calls[0][0].tools ?? {}).sort()
    ).toEqual(['getProductDetails', 'getRecommendations', 'searchProducts']);
  });

  it('returns a static chat fallback when Gemini generation fails', async () => {
    // Arrange
    generateTextError = new Error('Model unavailable');
    const errorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);

    // Act
    const response = await POST(
      makeRequest({
        messages: [{ role: 'user', content: 'Show me phones' }],
      })
    );
    const text = await response.text();

    // Assert
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe(
      'text/plain; charset=utf-8'
    );
    expect(response.headers.get('x-baci-chat-fallback')).toBe('static');
    expect(text).toBe(CUSTOMER_CHAT_FALLBACK_TEXT);
    expect(errorSpy).toHaveBeenCalledWith(
      '[Agentic Chat] Cloud provider fallback failed; returning static response:',
      'Model unavailable'
    );
  });

  it('returns a static chat fallback when Gemini returns empty text', async () => {
    generateTextResult = { text: '   ' };

    const response = await POST(
      makeRequest({
        messages: [{ role: 'user', content: 'Show me phones' }],
      })
    );
    const text = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get('x-baci-chat-fallback')).toBe('static');
    expect(text).toBe(CUSTOMER_CHAT_FALLBACK_TEXT);
  });

  it('uses tenant chatFallbackCopy override when cloud providers return empty text', async () => {
    generateTextResult = { text: '   ' };
    mockTenant = {
      agenticCheckoutEnabled: true,
      businessName: 'Demo Store',
      chatFallbackCopy: 'Custom store fallback copy via WhatsApp.',
      currencyCode: 'NGN',
      merchantId: 'merchant-1',
      merchantSlug: 'demo-store',
      priceNegotiationEnabled: true,
    };

    const response = await POST(
      makeRequest({
        messages: [{ role: 'user', content: 'Show me phones' }],
      })
    );
    const text = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get('x-baci-chat-fallback')).toBe('static');
    expect(text).toBe('Custom store fallback copy via WhatsApp.');
  });

  it('preserves client abort handling when Gemini generation aborts', async () => {
    const abortError = new Error('The operation was aborted');
    abortError.name = 'AbortError';
    generateTextError = abortError;
    const errorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);

    const response = await POST(
      makeAbortedRequest({
        messages: [{ role: 'user', content: 'Show me phones' }],
      })
    );
    const json = await response.json();

    expect(response.status).toBe(499);
    expect(json.error).toBe('Client Closed Request');
    expect(generateText).toHaveBeenCalledOnce();
    expect(generateText).toHaveBeenCalledWith(
      expect.objectContaining({
        abortSignal: expect.any(AbortSignal),
      })
    );
    expect(errorSpy).not.toHaveBeenCalled();
  });

  // ---- LLM server (llama.cpp / OpenAI-compatible) cases ----

  it('uses the LLM server when LLM_SERVER_URL is configured', async () => {
    llmServerUrl = TEST_LLM_SERVER_URL;
    llmServerBearer = TEST_LLM_SERVER_BEARER;

    const response = await POST(
      makeRequest({
        messages: [{ role: 'user', content: 'Show me phones' }],
      })
    );

    expect(response.status).toBe(200);
    expect(await response.text()).toBe('LLM response');
    expect(createLlmChatResponse).toHaveBeenCalledWith(
      expect.objectContaining({
        baseUrl: TEST_LLM_SERVER_URL,
        bearer: TEST_LLM_SERVER_BEARER,
        model: 'gemma-4-e4b',
        messages: expect.arrayContaining([
          expect.objectContaining({
            role: 'system',
            content: expect.stringContaining('VPS-hosted gemma-4-e4b'),
          }),
          expect.objectContaining({
            role: 'system',
            content: expect.stringContaining('cannot access live inventory'),
          }),
          expect.objectContaining({
            role: 'user',
            content: 'Show me phones',
          }),
        ]),
      })
    );
    const llmMessages = vi.mocked(createLlmChatResponse).mock.calls[0]?.[0]
      .messages;
    expect(llmMessages?.[0]?.content).not.toContain('commerce tools');
    expect(createOllamaAgenticChatResponse).not.toHaveBeenCalled();
    expect(generateText).not.toHaveBeenCalled();
  });

  it('holds back one chain attempt when calling the LLM server', async () => {
    llmServerUrl = TEST_LLM_SERVER_URL;
    llmServerBearer = TEST_LLM_SERVER_BEARER;

    const response = await POST(
      makeRequest({
        messages: [{ role: 'user', content: 'Show me phones' }],
      })
    );

    expect(response.status).toBe(200);
    const llmTimeoutMs = vi.mocked(createLlmChatResponse).mock.calls[0]?.[0]
      ?.timeoutMs;
    // 60s route budget minus the 25s Gemini-fallback reserve.
    expect(llmTimeoutMs).toBeLessThanOrEqual(35_000);
    expect(llmTimeoutMs).toBeGreaterThan(34_000);
  });

  it('prefers LLM server over Ollama when both are configured', async () => {
    llmServerUrl = TEST_LLM_SERVER_URL;
    llmServerBearer = TEST_LLM_SERVER_BEARER;
    ollamaBaseUrl = 'https://ollama.example.com';

    const response = await POST(
      makeRequest({
        messages: [{ role: 'user', content: 'Show me phones' }],
      })
    );

    expect(response.status).toBe(200);
    expect(await response.text()).toBe('LLM response');
    expect(createLlmChatResponse).toHaveBeenCalledOnce();
    expect(createOllamaAgenticChatResponse).not.toHaveBeenCalled();
  });

  it('uses Ollama when explicitly configured even if the LLM server is present', async () => {
    chatProvider = 'ollama';
    llmServerUrl = TEST_LLM_SERVER_URL;
    llmServerBearer = TEST_LLM_SERVER_BEARER;
    ollamaBaseUrl = 'https://ollama.example.com';

    const response = await POST(
      makeRequest({
        messages: [{ role: 'user', content: 'Show me phones' }],
      })
    );

    expect(response.status).toBe(200);
    expect(await response.text()).toBe('Gemma response');
    expect(createLlmChatResponse).not.toHaveBeenCalled();
    expect(createOllamaAgenticChatResponse).toHaveBeenCalledOnce();
    expect(generateText).not.toHaveBeenCalled();
  });

  it('falls back to Gemini when the LLM server request fails', async () => {
    llmServerUrl = TEST_LLM_SERVER_URL;
    llmServerBearer = TEST_LLM_SERVER_BEARER;
    llmError = new Error('LLM chat returned 502');
    const warnSpy = vi
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);

    const response = await POST(
      makeRequest({
        messages: [{ role: 'user', content: 'Show me phones' }],
      })
    );

    expect(response.status).toBe(200);
    expect(await response.text()).toBe('AI response');
    expect(createLlmChatResponse).toHaveBeenCalledOnce();
    expect(generateText).toHaveBeenCalledOnce();
    expect(warnSpy).toHaveBeenCalledWith(
      '[Agentic Chat] LLM server request failed; falling back to Gemini:',
      'LLM chat returned 502'
    );
  });

  it('falls back to Gemini when the LLM stream errors mid-flight', async () => {
    llmServerUrl = TEST_LLM_SERVER_URL;
    llmServerBearer = TEST_LLM_SERVER_BEARER;
    llmStreamError = new Error('Invalid LLM chat chunk JSON');
    const warnSpy = vi
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);

    const response = await POST(
      makeRequest({
        messages: [{ role: 'user', content: 'Show me phones' }],
      })
    );

    expect(response.status).toBe(200);
    expect(await response.text()).toBe('AI response');
    expect(createLlmChatResponse).toHaveBeenCalledOnce();
    expect(generateText).toHaveBeenCalledOnce();
    expect(warnSpy).toHaveBeenCalledWith(
      '[Agentic Chat] LLM server request failed; falling back to Gemini:',
      'Invalid LLM chat chunk JSON'
    );
  });

  it('falls back to Gemini when the LLM server returns an empty completion', async () => {
    llmServerUrl = TEST_LLM_SERVER_URL;
    llmServerBearer = TEST_LLM_SERVER_BEARER;
    llmResponseText = '   ';
    const warnSpy = vi
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);

    const response = await POST(
      makeRequest({
        messages: [{ role: 'user', content: 'Show me phones' }],
      })
    );

    expect(response.status).toBe(200);
    expect(await response.text()).toBe('AI response');
    expect(createLlmChatResponse).toHaveBeenCalledOnce();
    expect(generateText).toHaveBeenCalledOnce();
    expect(warnSpy).toHaveBeenCalledWith(
      '[Agentic Chat] LLM server request failed; falling back to Gemini:',
      'Chat returned an empty completion'
    );
  });

  it('does not fall back to Gemini when the client aborts the LLM request', async () => {
    llmServerUrl = TEST_LLM_SERVER_URL;
    llmServerBearer = TEST_LLM_SERVER_BEARER;
    llmError = new Error('LLM chat request aborted');
    const warnSpy = vi
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);

    const response = await POST(
      makeAbortedRequest({
        messages: [{ role: 'user', content: 'Show me phones' }],
      })
    );
    const json = await response.json();

    expect(response.status).toBe(499);
    expect(json.error).toBe('Client Closed Request');
    expect(createLlmChatResponse).toHaveBeenCalledOnce();
    expect(generateText).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('falls back to Gemini when the LLM server raises an internal AbortError', async () => {
    llmServerUrl = TEST_LLM_SERVER_URL;
    llmServerBearer = TEST_LLM_SERVER_BEARER;
    llmError = new Error('LLM upstream timed out');
    llmError.name = 'AbortError';
    const warnSpy = vi
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);

    const response = await POST(
      makeRequest({
        messages: [{ role: 'user', content: 'Show me phones' }],
      })
    );
    const text = await response.text();

    expect(response.status).toBe(200);
    expect(text).toBe('AI response');
    expect(createLlmChatResponse).toHaveBeenCalledOnce();
    expect(generateText).toHaveBeenCalledOnce();
    expect(warnSpy).toHaveBeenCalledWith(
      '[Agentic Chat] LLM server request failed; falling back to Gemini:',
      'LLM upstream timed out'
    );
  });

  it('does not fall back to Ollama when the LLM server fails (only to Gemini)', async () => {
    // Rationale: a misbehaving LLM server is a problem to surface, not silently
    // re-route to a stale Ollama. Two-step fallback adds latency without value
    // since Gemini is the durable safety net.
    llmServerUrl = TEST_LLM_SERVER_URL;
    llmServerBearer = TEST_LLM_SERVER_BEARER;
    ollamaBaseUrl = 'https://ollama.example.com';
    llmError = new Error('LLM chat returned 503');
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    const response = await POST(
      makeRequest({
        messages: [{ role: 'user', content: 'Show me phones' }],
      })
    );

    expect(response.status).toBe(200);
    expect(await response.text()).toBe('AI response');
    expect(createLlmChatResponse).toHaveBeenCalledOnce();
    expect(createOllamaAgenticChatResponse).not.toHaveBeenCalled();
    expect(generateText).toHaveBeenCalledOnce();
  });
});

describe('local merchandise identity and inventory', () => {
  const id = 'eeeeeeee-3333-4333-8333-333333333333';
  const row = {
    id,
    name: 'Sky Linen Dress',
    has_variants: false,
    manage_stock: true,
    price: 38000,
    slug: 'sky-linen-dress',
    image_url: null,
    brand: 'Sky',
    category: 'Dresses',
    description: null,
    stock: 4,
    status: 'active',
  };
  it('uses one deadline for an immediate and resumed merchant lookup', async () => {
    const { pendingMerchantLookup } = await import('./pending-merchant-lookup');
    const { handleSearchProducts } = await import('@/ai/chat-tool-handlers');
    if (!mockTenant) throw new Error('Missing tenant');
    const tenant = {
      ...mockTenant,
      merchantId: crypto.randomUUID(),
      currencyCode: 'NGN',
    };
    const { shoppingBrief } = await import(
      '@/lib/ekaette-shopping/shopping-evidence'
    );
    const question = 'How much is the linen dress?';
    const advice = { action: 'price', subject: null, priority: null } as const;
    const lookup = pendingMerchantLookup(tenant, () => 0);
    const prompt = 'Please give the amount in NGN';
    const token = await lookup.issue(question, prompt, undefined, advice);
    const request = makeRequest({});
    request.headers.set('x-baci-shopping-state', String(token));
    vi.mocked(handleSearchProducts).mockClear();
    const resume = await lookup.resume(request, [
      { role: 'user', content: question },
      { role: 'assistant', content: prompt },
      { role: 'user', content: '₦50000' },
    ]);
    expect(resume).toBeInstanceOf(Response);
    expect((resume as Response).headers.get('x-baci-chat-fallback')).toBe(
      'catalog_unavailable'
    );
    const direct = await lookup.resolve(
      request,
      question,
      shoppingBrief(question, 'NGN', advice)
    );
    expect(direct.headers.get('x-baci-chat-fallback')).toBe(
      'catalog_unavailable'
    );
    expect(handleSearchProducts).not.toHaveBeenCalled();
  });

  it('quotes the verified variant for each matching configurable listing', async () => {
    const { pendingMerchantLookup } = await import('./pending-merchant-lookup');
    const { handleSearchProducts } = await import('@/ai/chat-tool-handlers');
    const { shoppingBrief } = await import(
      '@/lib/ekaette-shopping/shopping-evidence'
    );
    if (!mockTenant) throw new Error('Missing tenant');
    const tenant = {
      ...mockTenant,
      merchantId: crypto.randomUUID(),
      currencyCode: 'NGN',
    };
    const question = 'How much is the linen dress?';
    const products = [
      row,
      {
        ...row,
        name: 'Lake Linen Dress',
        slug: 'lake-linen-dress',
        id: 'eeeeeeee-3333-4333-8333-333333333334',
      },
    ].map((item) => ({ ...item, has_variants: true }));
    vi.mocked(handleSearchProducts).mockResolvedValueOnce({
      total: 2,
      products,
    });
    catalogRpc.mockResolvedValueOnce({
      count: products.length,
      data: products.map((p, i) => ({
        id: String(i),
        product_id: p.id,
        attributes: { size: 'M' },
        price_override: i ? 55000 : 47000,
        stock_quantity: 2,
      })),
      error: null,
    });
    const lookup = pendingMerchantLookup(tenant, () => 3000);
    const answer = await lookup.resolve(
      makeRequest({}),
      question,
      shoppingBrief(question, 'NGN', {
        action: 'price',
        priority: null,
        subject: null,
      })
    );
    const text = await answer.text();
    expect(text).toMatch(/Sky Linen Dress[^\n]*47,?000/);
    expect(text).toMatch(/Lake Linen Dress[^\n]*55,?000/);
    expect(text).not.toMatch(/38,?000/);
  });

  it.each([
    [
      'Recommend a case for iPhone 13',
      false,
      'case iPhone 13',
      'Clear Case for iPhone 13',
    ],
    [
      'Recommend a case for iPhone 13 under USD 60',
      true,
      'case iPhone 13',
      'Clear Case for iPhone 13',
    ],
    [
      'Recommend a MacBook Air M2',
      false,
      'MacBook Air M2',
      'Apple MacBook Air M2',
    ],
    ['Recommend an iPad Air under USD 60', true, 'iPad Air', 'Apple iPad Air'],
    ['Recommend a Dell laptop', false, 'Dell laptop', 'Dell Laptop'],
    ['Recommend a Samsung phone', false, 'Samsung phone', 'Samsung Galaxy S23'],
    [
      'Recommend a Samsung phone under USD 500',
      true,
      'Samsung phone',
      'Samsung Galaxy S23',
    ],
    [
      'Recommend a Dell laptop under USD 500',
      true,
      'Dell laptop',
      'Dell Laptop',
    ],
  ] as const)('keeps the merchant product identity for %s', async (content, correct, query, expected) => {
    chatProvider = 'gemini';
    rateLimitAllowed = true;
    mockTenant = {
      merchantId: crypto.randomUUID(),
      agenticCheckoutEnabled: false,
      merchantSlug: 'cases',
      businessName: 'Cases',
      currencyCode: 'NGN',
      priceNegotiationEnabled: false,
    };
    const { generateKeyPairSync } = await import('node:crypto');
    const { privateKey } = generateKeyPairSync('ed25519');
    vi.stubEnv(
      'EKAETTE_PRIVATE_SIGNING_KEY',
      privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')
    );
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockImplementation(async () =>
          Response.json({ action: 'recommend', subject: null, priority: null })
        )
    );
    const { handleSearchProducts } = await import('@/ai/chat-tool-handlers');
    vi.mocked(handleSearchProducts)
      .mockReset()
      .mockResolvedValue({
        total: 4,
        products: [
          'iPhone 13 Pro Case',
          'iPhone 12 Case',
          'Apple iPhone 13',
          'Apple MacBook Air M1',
          'Case for MacBook Air M2',
          'Apple iPad Pro',
          'Lenovo Laptop',
          'Samsung Galaxy Tab S8',
          expected,
        ].map((name, i) => ({
          ...row,
          name,
          price: 20000 + i * 1000,
          id: `eeeeeeee-3333-4333-8333-33333333333${i}`,
          category:
            name === 'Samsung Galaxy S23' || name === 'Apple iPhone 13'
              ? 'Smartphones'
              : name === 'Samsung Galaxy Tab S8' ||
                  name.startsWith('Apple iPad')
                ? 'Tablets'
                : name.startsWith('Apple MacBook') || name.endsWith('Laptop')
                  ? 'Laptops'
                  : 'Accessories',
        })),
      });
    try {
      const first = { role: 'user', content };
      let response = await POST(makeRequest({ messages: [first] }));
      if (correct) {
        const token = response.headers.get('x-baci-shopping-state');
        expect(token).toMatch(/^ek1/);
        const req = makeRequest({
          messages: [
            first,
            { role: 'assistant', content: await response.text() },
            { role: 'user', content: '₦50,000' },
          ],
        });
        req.headers.set('x-baci-shopping-state', token ?? '');
        response = await POST(req);
      }
      const result = await response.text();
      expect(handleSearchProducts).toHaveBeenCalledWith(
        expect.objectContaining({ query }),
        expect.objectContaining({ merchantId: mockTenant.merchantId }),
        expect.any(AbortSignal),
        'ranked-option-price'
      );
      expect(result).toContain(expected);
      expect(result).not.toMatch(
        /13 Pro Case|12 Case|Apple iPhone 13|Case for MacBook Air M2|MacBook Air M1|iPad Pro|Lenovo Laptop|Galaxy Tab|buy a single unit/
      );
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });
  it.each([
    ['recommend', 'Recommend a linen dress', true, 4, true],
    [
      'recommend',
      'Recommend a linen dress under ₦50,000',
      true,
      4,
      false,
      50000,
    ],
    [
      'recommend',
      'Recommend a linen dress under ₦76,000',
      true,
      4,
      false,
      76000,
    ],
    [
      'recommend',
      'Recommend a linen dress under ₦80,000',
      true,
      4,
      true,
      80000,
    ],
    ['stock', 'Is the linen dress sold out?', true, 4, true],
    ['stock', 'Is the linen dress sold out?', true, 0, false],
    ['stock', 'Is the linen dress available?', true, 0, false],
    ['stock', 'Is the linen dress available?', false, 0, true],
    ['stock', 'Is the linen dress available?', true, 1, false],
    ['recommend', 'Recommend a linen dress', true, 0, false],
  ] as const)('resolves %s on merchant stock for %s tracked=%s inventory=%d', async (action, content, manage_stock, stock, sellable, maxPrice?: number) => {
    chatProvider = 'gemini';
    rateLimitAllowed = true;
    mockTenant = {
      merchantId: crypto.randomUUID(),
      agenticCheckoutEnabled: false,
      merchantSlug: 'apparel',
      businessName: 'Apparel',
      currencyCode: 'NGN',
      priceNegotiationEnabled: false,
    };
    const { generateKeyPairSync } = await import('node:crypto');
    const { privateKey } = generateKeyPairSync('ed25519');
    vi.stubEnv(
      'EKAETTE_PRIVATE_SIGNING_KEY',
      privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')
    );
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          Response.json({ action, subject: null, priority: null })
        )
    );
    const { handleSearchProducts } = await import('@/ai/chat-tool-handlers');
    vi.mocked(handleSearchProducts)
      .mockReset()
      .mockResolvedValue({
        total: 1,
        products: [{ ...row, manage_stock, stock, minimum_order_quantity: 2 }],
      });
    try {
      const response = await POST(
        makeRequest({ messages: [{ role: 'user', content }] })
      );
      const answer = await response.text();
      expect(handleSearchProducts).toHaveBeenCalledWith(
        {
          query: 'linen dress',
          ...(maxPrice ? { maxPrice: maxPrice * (1 - Number.EPSILON) } : {}),
        },
        expect.objectContaining({ merchantId: mockTenant.merchantId }),
        expect.any(AbortSignal),
        'ranked-option-price'
      );
      if (sellable) expect(answer).toContain(row.name);
      else {
        expect(answer).not.toContain(row.name);
        expect(answer).toMatch(/stock|available|limit|spend/i);
      }
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
});
