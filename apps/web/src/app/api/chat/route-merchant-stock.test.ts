import { expect, it, vi } from 'vitest';
import { POST, routeState } from './route.test-support';
import { makeRequest, row } from './route-requests.test-support';

it.each([
  ['recommend', 'Recommend a linen dress', true, 4, true],
  ['recommend', 'Recommend a linen dress under ₦50,000', true, 4, false, 50000],
  ['recommend', 'Recommend a linen dress under ₦76,000', true, 4, false, 76000],
  ['recommend', 'Recommend a linen dress under ₦80,000', true, 4, true, 80000],
  ['stock', 'Is the linen dress sold out?', true, 4, true],
  ['stock', 'Is the linen dress sold out?', true, 0, false],
  ['stock', 'Is the linen dress available?', true, 0, false],
  ['stock', 'Is the linen dress available?', false, 0, true],
  ['stock', 'Is the linen dress available?', true, 1, false],
  ['recommend', 'Recommend a linen dress', true, 0, false],
] as const)('resolves %s on merchant stock for %s tracked=%s inventory=%d', async (action, content, manage_stock, stock, sellable, maxPrice?: number) => {
  routeState.chatProvider = 'gemini';
  routeState.rateLimitAllowed = true;
  routeState.mockTenant = {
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
      expect.objectContaining({ merchantId: routeState.mockTenant.merchantId }),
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
