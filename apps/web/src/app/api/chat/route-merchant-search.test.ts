import { expect, it, vi } from 'vitest';
import { generateText, POST, routeState } from './route.test-support';
import { makeRequest } from './route-requests.test-support';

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
  routeState.chatProvider = 'gemini';
  if (!routeState.mockTenant) throw new Error('Missing tenant fixture');
  routeState.mockTenant.merchantId = 'fceb64ff-2b81-4967-bdb3-f1211c466733';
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
      expect.objectContaining({ merchantId: routeState.mockTenant.merchantId }),
      expect.any(AbortSignal),
      'ranked-option-price'
    );
    expect(response.headers.get('x-baci-chat-catalog')).toBe('checked');
    expect(generateText).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
