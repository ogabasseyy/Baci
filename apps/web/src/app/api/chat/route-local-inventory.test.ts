import { expect, it, vi } from 'vitest';
import {
  catalogRpc,
  generateText,
  POST,
  routeState,
} from './route.test-support';
import { makeRequest } from './route-requests.test-support';

it.each([
  ['Is the iPhone 16 Wi-Fi only available?', true, 49000],
  ['Is the iPhone 16 Wi-Fi only available?', false, undefined],
  ['Is the iPhone 16 available?', true, 80000],
] as const)('verifies connectivity in the catalogue before quoting %s (Wi-Fi SKU in stock %s)', async (content, inStock, price) => {
  routeState.chatProvider = 'gemini';
  if (!routeState.mockTenant) throw new Error('missing tenant');
  routeState.mockTenant.merchantId = crypto.randomUUID();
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
  routeState.chatProvider = 'gemini';
  if (!routeState.mockTenant) throw new Error('Missing tenant fixture');
  routeState.mockTenant.merchantId = crypto.randomUUID();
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
      expect(vi.mocked(handleSearchProducts).mock.calls[0]?.[0]).toMatchObject({
        maxPrice: maxPrice * (1 - Number.EPSILON),
      });
    expect(reply.includes('Sky Linen Dress')).toBe(expected);
    expect(generateText).not.toHaveBeenCalled();
    expect(response.headers.get('x-baci-chat-fallback')).toBeNull();
  } finally {
    vi.unstubAllEnvs();
    vi.mocked(handleSearchProducts).mockReset();
  }
});
it('keeps a complete catalogue comparison when the interpreter is unconfigured', async () => {
  routeState.chatProvider = 'gemini';
  if (!routeState.mockTenant) throw new Error('Missing tenant fixture');
  routeState.mockTenant.merchantId = crypto.randomUUID();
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
