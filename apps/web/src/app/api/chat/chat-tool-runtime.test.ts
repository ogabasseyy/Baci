import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn().mockResolvedValue({ count: 0, data: [], error: null }),
  handleSearchProducts: vi.fn(),
  handleGetProductDetails: vi.fn(),
  handleCreateVirtualAccount: vi.fn(),
  handleCheckPaymentStatus: vi.fn(),
  handleCancelOrder: vi.fn(),
  handleGetRecommendations: vi.fn(),
  handleAddToCart: vi.fn(),
}));

vi.mock('@/ai/chat-tool-handlers', () => mocks);
vi.mock('@/lib/supabase/public', () => ({
  createPublicClient: () => ({ rpc: mocks.rpc }),
}));
vi.mock('@/ai/chat-order-cancellation', () => ({
  handleCancelOrder: mocks.handleCancelOrder,
}));

import { createAiSdkAgenticChatTools } from '@/app/api/chat/chat-tool-runtime';

describe('chat tool runtime', () => {
  it.each([
    'searchProducts',
    'addToCart',
  ] as const)('propagates %s rejection without reporting a product result', async (name) => {
    const error = new Error('Catalog unavailable');
    const onToolResult = vi.fn();
    const tools = createAiSdkAgenticChatTools('session-1', { onToolResult });
    const handler =
      name === 'searchProducts'
        ? mocks.handleSearchProducts
        : mocks.handleAddToCart;
    handler.mockRejectedValueOnce(error);
    const execution =
      name === 'searchProducts'
        ? tools.searchProducts.execute({ query: 'iPhone' })
        : tools.addToCart.execute({ productId: 'p1', quantity: 2 });
    await expect(execution).rejects.toBe(error);
    expect(onToolResult).not.toHaveBeenCalled();
  });
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.handleSearchProducts.mockResolvedValue({
      products: [{ id: 'p1', name: 'iPhone 11' }],
      total: 1,
    });
    mocks.handleCreateVirtualAccount.mockResolvedValue({
      success: false,
      error: 'Unavailable',
    });
    mocks.handleCheckPaymentStatus.mockResolvedValue({
      status: 'pending',
      orderId: 'order-1',
    });
    mocks.handleCancelOrder.mockResolvedValue({
      success: true,
      status: 'cancelled',
      orderId: 'order-1',
    });
  });

  it('passes session-scoped tools to the AI SDK Gemini path', async () => {
    const tools = createAiSdkAgenticChatTools('session-1');
    const response = await tools.createVirtualAccount.execute({});

    expect(JSON.parse(response)).toEqual({
      success: false,
      error: 'Unavailable',
    });
    expect(mocks.handleCreateVirtualAccount).toHaveBeenCalledWith(
      {},
      'session-1'
    );
  });

  it('passes the chat session to payment status lookups', async () => {
    const tools = createAiSdkAgenticChatTools('session-1');
    const response = await tools.checkPaymentStatus.execute({
      orderId: 'order-1',
    });

    expect(JSON.parse(response)).toEqual({
      status: 'pending',
      orderId: 'order-1',
    });
    expect(mocks.handleCheckPaymentStatus).toHaveBeenCalledWith(
      { orderId: 'order-1' },
      'session-1'
    );
  });

  it('reports trusted product tool results to the presentation collector', async () => {
    const onToolResult = vi.fn();
    const tools = createAiSdkAgenticChatTools('session-1', { onToolResult });

    await tools.searchProducts.execute({ query: 'iPhone' });

    expect(onToolResult).toHaveBeenCalledWith('searchProducts', {
      products: [{ id: 'p1', name: 'iPhone 11' }],
      total: 1,
    });
  });

  it('passes the validated cart quantity with add-to-cart presentation data', async () => {
    mocks.handleAddToCart.mockResolvedValueOnce({
      id: 'p1',
      name: 'iPhone 11',
    });
    const onToolResult = vi.fn();
    const tools = createAiSdkAgenticChatTools('session-1', { onToolResult });

    await tools.addToCart.execute({ productId: 'p1', quantity: 2 });

    expect(onToolResult).toHaveBeenCalledWith(
      'addToCart',
      { id: 'p1', name: 'iPhone 11' },
      { quantity: 2 }
    );
  });

  it('executes order cancellation through the AI SDK tools', async () => {
    const tools = createAiSdkAgenticChatTools('session-1');
    const response = await tools.cancelOrder.execute({
      orderNumber: '#00001234',
      customerEmail: 'buyer@example.com',
    });

    expect(JSON.parse(response)).toEqual({
      success: true,
      status: 'cancelled',
      orderId: 'order-1',
    });
    expect(mocks.handleCancelOrder).toHaveBeenCalledWith({
      orderNumber: '#00001234',
      customerEmail: 'buyer@example.com',
    });
  });

  it('reports a completed commerce side effect to the provider-chain guard', async () => {
    const onSideEffect = vi.fn();
    const tools = createAiSdkAgenticChatTools('session-1', { onSideEffect });

    await tools.cancelOrder.execute({
      orderNumber: '#00001234',
      customerEmail: 'buyer@example.com',
    });

    expect(onSideEffect).toHaveBeenCalledWith('cancelOrder');
  });

  it('reports an inserted chat order even when virtual-account creation is unavailable', async () => {
    mocks.handleCreateVirtualAccount.mockResolvedValueOnce({
      success: false,
      orderId: 'order-1',
      error: 'Unavailable',
    });
    const onSideEffect = vi.fn();
    const tools = createAiSdkAgenticChatTools('session-1', { onSideEffect });

    await tools.createVirtualAccount.execute({});

    expect(onSideEffect).toHaveBeenCalledWith('createVirtualAccount');
  });

  describe('bugfix: concurrent duplicate side-effecting tool calls', () => {
    it('runs createVirtualAccount only once when duplicate parallel calls arrive in one AI-SDK step', async () => {
      // The AI SDK runs a step's tool calls concurrently; without dedupe each
      // duplicate would insert its own chat_orders row.
      const tools = createAiSdkAgenticChatTools('session-1');

      const [first, second] = await Promise.all([
        tools.createVirtualAccount.execute({}),
        tools.createVirtualAccount.execute({}),
      ]);

      expect(mocks.handleCreateVirtualAccount).toHaveBeenCalledTimes(1);
      expect(first).toBe(second);
    });

    it('cancels an order only once for duplicate parallel cancels of the same order', async () => {
      const tools = createAiSdkAgenticChatTools('session-1');
      const params = {
        orderNumber: '#00001234',
        customerEmail: 'buyer@example.com',
      };

      await Promise.all([
        tools.cancelOrder.execute({ ...params }),
        tools.cancelOrder.execute({ ...params }),
      ]);

      expect(mocks.handleCancelOrder).toHaveBeenCalledTimes(1);
    });

    it('still cancels each DISTINCT order when different cancels arrive in one turn', async () => {
      const tools = createAiSdkAgenticChatTools('session-1');

      await Promise.all([
        tools.cancelOrder.execute({
          orderNumber: '#0001',
          customerEmail: 'buyer@example.com',
        }),
        tools.cancelOrder.execute({
          orderNumber: '#0002',
          customerEmail: 'buyer@example.com',
        }),
      ]);

      expect(mocks.handleCancelOrder).toHaveBeenCalledTimes(2);
    });

    it('scopes dedupe per request — a fresh tools instance runs the side effect again', async () => {
      const params = {
        orderNumber: '#00001234',
        customerEmail: 'buyer@example.com',
      };

      await createAiSdkAgenticChatTools('session-1').cancelOrder.execute({
        ...params,
      });
      await createAiSdkAgenticChatTools('session-1').cancelOrder.execute({
        ...params,
      });

      expect(mocks.handleCancelOrder).toHaveBeenCalledTimes(2);
    });

    it('re-runs a sequential duplicate on the SAME instance once the first has settled', async () => {
      // Not concurrent: the first call fully settles (and its in-flight entry
      // clears) before the second starts — a legitimate re-attempt, not an
      // overlapping duplicate, so it must run again rather than replay the
      // cached result.
      const tools = createAiSdkAgenticChatTools('session-1');
      const params = {
        orderNumber: '#00001234',
        customerEmail: 'buyer@example.com',
      };

      await tools.cancelOrder.execute({ ...params });
      await tools.cancelOrder.execute({ ...params });

      expect(mocks.handleCancelOrder).toHaveBeenCalledTimes(2);
    });

    it('allows a retry after a side effect rejects instead of replaying the failure', async () => {
      mocks.handleCancelOrder
        .mockRejectedValueOnce(new Error('transient failure'))
        .mockResolvedValueOnce({
          success: true,
          status: 'cancelled',
          orderId: 'order-1',
        });
      const tools = createAiSdkAgenticChatTools('session-1');
      const params = {
        orderNumber: '#00001234',
        customerEmail: 'buyer@example.com',
      };

      await expect(tools.cancelOrder.execute({ ...params })).rejects.toThrow(
        'transient failure'
      );

      const retry = await tools.cancelOrder.execute({ ...params });
      expect(JSON.parse(retry)).toEqual({
        success: true,
        status: 'cancelled',
        orderId: 'order-1',
      });
      expect(mocks.handleCancelOrder).toHaveBeenCalledTimes(2);
    });
  });

  it('removes commerce tools when agentic checkout is disabled', () => {
    const tools = createAiSdkAgenticChatTools('session-1', {
      agenticCheckoutEnabled: false,
    });

    expect(tools).not.toHaveProperty('cancelOrder');
    expect(tools).not.toHaveProperty('createVirtualAccount');
    expect(tools).not.toHaveProperty('checkPaymentStatus');
    expect(tools).toHaveProperty('searchProducts');
    expect(tools).toHaveProperty('getProductDetails');
  });
});
it('enforces a local ceiling before the model and cards see any catalog tool output', async () => {
  const onToolResult = vi.fn();
  const tools = createAiSdkAgenticChatTools('local', {
    onToolResult,
    limit: { amount: 300000, exclusive: true },
  });
  const products = [
    { id: 'inside', status: 'active', stock: 2, price: 200000 },
    { id: 'outside', status: 'active', stock: 2, price: 300000 },
  ];
  mocks.handleSearchProducts.mockResolvedValueOnce({ products, total: 2 });
  mocks.handleGetProductDetails.mockResolvedValueOnce(products[1]);
  mocks.handleGetRecommendations.mockResolvedValueOnce(products);
  const result = await tools.searchProducts.execute({
    query: 'phone',
    maxPrice: 600000,
  });
  expect(JSON.parse(result)).toEqual({ products: [products[0]], total: 1 });
  expect(mocks.handleSearchProducts).toHaveBeenCalledWith(
    {
      query: 'phone',
      maxPrice: 300000 * (1 - Number.EPSILON),
    },
    undefined,
    undefined,
    'ranked-option-price'
  );
  expect(
    await tools.getProductDetails.execute({ productId: 'outside' })
  ).not.toContain('outside');
  expect(
    JSON.parse(
      await tools.getRecommendations.execute({
        type: 'upsell',
        productId: 'inside',
      })
    )
  ).toEqual([products[0]]);
  expect(JSON.stringify(onToolResult.mock.calls)).not.toContain('outside');
});
it('does not present a different configuration or a variant parent as an exact offer', async () => {
  const onToolResult = vi.fn();
  const tools = createAiSdkAgenticChatTools('local', {
    onToolResult,
    selection: { colors: ['blue'], conditions: ['used'], storage: [256] },
  });
  const item = {
    id: 'ok',
    status: 'active',
    stock: 2,
    name: 'iPhone 13 Blue 256GB',
    price: 100,
    condition: 'used',
  };
  const products = [
    item,
    { ...item, id: 'red', name: 'iPhone 13 Red 256GB' },
    { ...item, id: 'small', name: 'iPhone 13 Blue 128GB' },
    { ...item, id: 'wrong', condition: 'new' },
    { ...item, id: 'parent', has_variants: true },
  ];
  mocks.handleSearchProducts.mockResolvedValueOnce({
    products,
    total: products.length,
  });
  const result = await tools.searchProducts.execute({ query: 'phone' });
  expect(JSON.parse(result)).toEqual({ products: [item], total: 1 });
  expect(onToolResult).toHaveBeenCalledWith('searchProducts', {
    products: [item],
    total: 1,
  });
});
it('binds a private candidate to the matching merchant catalogue search and results', async () => {
  const tools = createAiSdkAgenticChatTools('local', { models: ['iphone 13'] });
  const phone = {
    id: 'ok',
    status: 'active',
    stock: 2,
    name: 'iPhone 13 Blue 256GB',
    price: 100,
  };
  const products = [
    phone,
    { ...phone, id: 'other', name: 'iPhone 13 Pro' },
    { ...phone, id: 'case', name: 'iPhone 13 case' },
    { ...phone, id: 'spares', name: 'Replacement Battery for iPhone 13' },
    { ...phone, id: 'screen', name: 'iPhone 13 Replacement Screen' },
    { ...phone, id: 'label', name: 'iPhone 13', category: 'Accessories' },
  ];
  mocks.handleSearchProducts.mockResolvedValueOnce({
    products,
    total: products.length,
  });
  const result = await tools.searchProducts.execute({ query: 'Candidate 1' });
  expect(mocks.handleSearchProducts).toHaveBeenCalledWith(
    {
      query: 'iphone 13',
    },
    undefined,
    undefined,
    'ranked-option-price'
  );
  expect(JSON.parse(result)).toEqual({ products: [phone], total: 1 });
});
it('checks the minimum payable cost at and either side of a spending limit', async () => {
  const { eligibleListing } = await import('./eligible-listing');
  const candidate = {
    name: 'Linen shirt',
    id: '123',
    price: 38000,
    minimum_order_quantity: 2,
    brand: null,
    category: null,
    status: 'active',
    stock: 3,
    description: null,
    image_url: null,
  };
  for (const [amount, exclusive, expected] of [
    [50000, false, false],
    [76000, true, false],
    [76000, false, true],
    [77000, true, true],
  ] as const)
    expect(eligibleListing({ limit: { amount, exclusive } })(candidate)).toBe(
      expected
    );
});

it('uses one validated offer for recovery search, details, recommendations and presentation', async () => {
  const onToolResult = vi.fn();
  const options = {
    limit: { amount: 300000, exclusive: true },
    onToolResult,
    selection: { storage: [128], conditions: [], colors: ['blue'] },
  };
  const tools = createAiSdkAgenticChatTools('public', options);
  const row = {
    id: 'valid',
    name: 'Phone',
    image_url: 'https://example.org/red.png',
    status: 'active',
    has_variants: true,
    manage_stock: true,
    stock: 0,
    price: 400000,
  };
  const bad = { ...row, id: 'unaffordable', price: 1000, stock: 20 };
  const offer = {
    id: 'a',
    product_id: 'valid',
    primary_image: 'https://example.org/blue.png',
    attributes: { Colour: 'Blue', Storage: '128 GB' },
    price_override: 250000,
    stock_quantity: 2,
  };
  const other = {
    ...offer,
    id: 'b',
    product_id: 'unaffordable',
    price_override: 310000,
  };
  mocks.rpc
    .mockResolvedValueOnce({ count: 2, data: [offer, other], error: null })
    .mockResolvedValueOnce({ count: 1, data: [offer], error: null })
    .mockResolvedValueOnce({ count: 2, data: [other, offer], error: null });
  mocks.handleSearchProducts.mockResolvedValueOnce({
    products: [row, bad],
    total: 2,
  });
  mocks.handleGetProductDetails.mockResolvedValueOnce(row);
  mocks.handleGetRecommendations.mockResolvedValueOnce([bad, row]);
  const expected = {
    ...row,
    image_url: offer.primary_image,
    price: 250000,
    stock: 2,
  };
  const found = JSON.parse(
    await tools.searchProducts.execute({ query: 'Phone' })
  );
  expect(found).toEqual({ products: [expected], total: 1 });
  expect(
    JSON.parse(await tools.getProductDetails.execute({ productId: row.id }))
  ).toEqual(expected);
  expect(
    JSON.parse(
      await tools.getRecommendations.execute({
        productId: 'another',
        type: 'upsell',
      })
    )
  ).toEqual([expected]);
  expect(mocks.handleGetRecommendations).toHaveBeenCalledWith(
    { productId: 'another', type: 'upsell' },
    undefined,
    undefined,
    'throw'
  );
  expect(onToolResult).toHaveBeenCalledTimes(3);
  expect(JSON.stringify(onToolResult.mock.calls)).not.toContain('unaffordable');
  mocks.rpc.mockResolvedValueOnce({
    data: null,
    error: new Error('inventory unavailable'),
  });
  mocks.handleSearchProducts.mockResolvedValueOnce({
    products: [row],
    total: 1,
  });
  await expect(
    tools.searchProducts.execute({ query: 'Phone' })
  ).rejects.toThrow('Catalog options unavailable');
  expect(onToolResult).toHaveBeenCalledTimes(3);
});

it('applies a search price floor before choosing between variants', async () => {
  const tools = createAiSdkAgenticChatTools('read-only', {
    catalogTenant: { merchantId: 'merchant' },
  });
  const row = {
    id: 'item',
    status: 'active',
    name: 'Dress',
    price: 10000,
    has_variants: true,
    manage_stock: true,
    stock: 0,
  };
  mocks.handleSearchProducts.mockResolvedValueOnce({
    products: [row],
    total: 1,
  });
  mocks.rpc.mockResolvedValueOnce({
    count: 2,
    data: [10000, 30000].map((price) => ({
      id: String(price),
      product_id: 'item',
      price_override: price,
      stock_quantity: 2,
    })),
    error: null,
  });
  const result = JSON.parse(
    await tools.searchProducts.execute({
      query: 'Dress',
      minPrice: 20000,
      maxPrice: 40000,
    })
  );
  expect(result.products).toMatchObject([{ id: 'item', price: 30000 }]);
});
it('intersects trusted model search with both tool price bounds', async () => {
  const tools = createAiSdkAgenticChatTools('local', {
    models: ['iphone 13'],
    limit: { amount: 300000, exclusive: true },
  });
  const row = {
    id: 'phone',
    name: 'iPhone 13',
    status: 'active',
    has_variants: true,
    price: 100000,
    stock: 0,
    manage_stock: true,
  };
  const data = [100000, 250000, 300000].map((price) => ({
    id: String(price),
    product_id: 'phone',
    stock_quantity: 2,
    price_override: price,
  }));
  for (const [minPrice, maxPrice, expected] of [
    [200000, 265000, 250000],
    [260000, 500000, undefined],
    [120000, 180000, undefined],
  ] as const) {
    mocks.handleSearchProducts.mockResolvedValueOnce({
      products: [row],
      total: 1,
    });
    mocks.rpc.mockResolvedValueOnce({ count: data.length, data, error: null });
    const result = JSON.parse(
      await tools.searchProducts.execute({
        query: 'Candidate 1',
        minPrice,
        maxPrice,
      })
    );
    expect.soft(mocks.handleSearchProducts).toHaveBeenLastCalledWith(
      {
        query: 'iphone 13',
        minPrice,
        maxPrice: Math.min(maxPrice, 300000 * (1 - Number.EPSILON)),
      },
      undefined,
      undefined,
      'ranked-option-price'
    );
    expect.soft(result.products[0]?.price).toBe(expected);
  }
});
it.each([
  ['UK Used', 'used'],
  ['refurbished', 'open_box'],
])('matches canonical condition for %s', async (condition, expected) => {
  const { eligibleListing } = await import('./eligible-listing');
  const row = {
    name: 'Phone',
    id: 'phone',
    status: 'active',
    price: 1000,
    condition,
    stock: 1,
    brand: null,
    category: null,
    description: null,
    image_url: null,
  };
  expect(
    eligibleListing({
      selection: { conditions: [expected], storage: [], colors: [] },
    })(row)
  ).toBe(true);
});

it('gives each eligible comparison model a visible card after filtering and deduplication', async () => {
  const { createChatPresentationEventCollector } = await import(
    './create-chat-presentation-event-collector'
  );
  const collector = createChatPresentationEventCollector();
  const tools = createAiSdkAgenticChatTools('public', {
    models: ['iphone 12', 'iphone 13'],
    onToolResult: (name, result) => collector.capture(name, result),
  });
  const item = (i: number, name: string) => ({
    id: `eeeeeeee-3333-4333-8333-33333333333${i}`,
    status: 'active',
    name,
    price: 200000 + i,
    stock: 2,
    manage_stock: true,
    has_variants: false,
    category: 'Phones',
    slug: `item-${i}`,
    brand: 'Apple',
    description: null,
    image_url: null,
  });
  const first = Array.from({ length: 7 }, (_, i) => item(i, 'iPhone 12'));
  const second = item(7, 'iPhone 13');
  const excluded = { ...item(8, 'iPhone 13'), stock: 0 };
  mocks.handleSearchProducts
    .mockResolvedValueOnce({ products: first, total: first.length })
    .mockResolvedValueOnce({
      products: [first[0], excluded, second],
      total: 3,
    });
  const result = JSON.parse(
    await tools.searchProducts.execute({ query: 'both' })
  );
  expect(result.total).toBe(8);
  expect(result.products.slice(0, 2)).toEqual([first[0], second]);
  const cards = collector.getEvents().flatMap((e) => e.products);
  expect(cards.map((p) => p.name).slice(0, 2)).toEqual([
    'iPhone 12',
    'iPhone 13',
  ]);
  expect(new Set(cards.map((p) => p.id)).size).toBe(cards.length);
});

it('binds recovery results and visible cards to the resolved category across all tools', async () => {
  const onToolResult = vi.fn();
  const tools = createAiSdkAgenticChatTools('public', {
    category: 'laptops',
    catalogTenant: { merchantId: 'shop' },
    onToolResult,
  });
  const laptop = {
    id: 'laptop',
    name: 'ThinkPad T14',
    category: 'Business Laptops',
    status: 'active',
    price: 500000,
    stock: 1,
    has_variants: false,
  };
  const accessory = {
    ...laptop,
    id: 'case',
    name: 'ThinkPad Slim Sleeve',
    category: 'Laptop Accessories',
  };
  const unrelated = {
    ...laptop,
    id: 'tablet',
    name: 'Google Pixel Tablet',
    category: 'Tablets',
  };
  const products = [accessory, unrelated, laptop];
  mocks.handleSearchProducts.mockResolvedValueOnce({ products, total: 3 });
  mocks.handleGetProductDetails.mockResolvedValueOnce(accessory);
  mocks.handleGetRecommendations.mockResolvedValueOnce(products);
  expect(
    JSON.parse(await tools.searchProducts.execute({ query: 'laptops' }))
  ).toEqual({ products: [laptop], total: 1 });
  expect(
    JSON.parse(
      await tools.getProductDetails.execute({ productId: accessory.id })
    )
  ).toBeNull();
  expect(
    JSON.parse(
      await tools.getRecommendations.execute({
        productId: laptop.id,
        type: 'upsell',
      })
    )
  ).toEqual([laptop]);
  expect(onToolResult).toHaveBeenCalledTimes(3);
  expect(JSON.stringify(onToolResult.mock.calls)).not.toMatch(/Sleeve|Pixel/);
});

it('excludes the strict ceiling before limiting the ranked catalogue to ten', async () => {
  const tools = createAiSdkAgenticChatTools('local', {
    limit: { amount: 300000, exclusive: true },
  });
  const ranked = Array.from({ length: 11 }, (_, index) => ({
    id: String(index),
    status: 'active',
    stock: 2,
    price: index === 10 ? 299999.99 : 300000,
  }));
  mocks.handleSearchProducts.mockImplementationOnce(({ maxPrice }) => {
    const products = ranked.filter((p) => p.price <= maxPrice).slice(0, 10);
    return { products, total: products.length };
  });
  const result = await tools.searchProducts.execute({ query: 'phone' });
  expect(JSON.parse(result).products).toEqual([ranked[10]]);
});
