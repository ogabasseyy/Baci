import { expect, it, vi } from 'vitest';
import {
  catalogRpc,
  generateText,
  POST,
  routeState,
  TEST_LLM_SERVER_BEARER,
  TEST_LLM_SERVER_URL,
} from './route.test-support';
import { makeRequest } from './route-requests.test-support';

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
  routeState.chatProvider = 'gemini';
  if (!routeState.mockTenant) throw new Error('Missing tenant fixture');
  routeState.mockTenant.merchantId = crypto.randomUUID();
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
          store?.merchantId === routeState.mockTenant?.merchantId &&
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
  routeState.chatProvider = 'gemini';
  if (!routeState.mockTenant) throw new Error('missing fixture');
  routeState.mockTenant.merchantId = crypto.randomUUID();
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
  routeState.chatProvider = 'llm';
  routeState.llmServerUrl = TEST_LLM_SERVER_URL;
  routeState.llmServerBearer = TEST_LLM_SERVER_BEARER;
  routeState.llmError = new Error('LLM upstream unavailable');
  if (!routeState.mockTenant) throw new Error('missing fixture');
  routeState.mockTenant.merchantId = crypto.randomUUID();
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
