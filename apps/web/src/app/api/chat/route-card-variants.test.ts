import { expect, it, vi } from 'vitest';
import {
  catalogRpc,
  generateText,
  POST,
  routeState,
} from './route.test-support';
import { makeRequest } from './route-requests.test-support';

it.each([
  true,
  false,
])('rechecks the quoted variant after a rendered card round trip with signing configured=%s', async (configured) => {
  routeState.chatProvider = 'gemini';
  if (!routeState.mockTenant) throw new Error('Missing tenant fixture');
  routeState.mockTenant.merchantId = crypto.randomUUID();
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
