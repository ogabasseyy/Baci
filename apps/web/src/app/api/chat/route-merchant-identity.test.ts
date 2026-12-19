import { expect, it, vi } from 'vitest';
import { POST, routeState } from './route.test-support';
import { makeRequest, row } from './route-requests.test-support';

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
  ['Recommend a Dell laptop under USD 500', true, 'Dell laptop', 'Dell Laptop'],
] as const)('keeps the merchant product identity for %s', async (content, correct, query, expected) => {
  routeState.chatProvider = 'gemini';
  routeState.rateLimitAllowed = true;
  routeState.mockTenant = {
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
            : name === 'Samsung Galaxy Tab S8' || name.startsWith('Apple iPad')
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
      expect.objectContaining({ merchantId: routeState.mockTenant.merchantId }),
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
