import { expect, it, vi } from 'vitest';
import { generateText, POST, routeState } from './route.test-support';
import { makeRequest } from './route-requests.test-support';

it('keeps distinct MacBook models and accessory categories separate', async () => {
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
  const { handleSearchProducts } = await import('@/ai/chat-tool-handlers');
  for (const [action, content] of [
    ['price', 'How much is the MacBook Air M2?'],
    ['stock', 'Is the MacBook Air M2 available?'],
  ]) {
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({ action, priority: null, subject: null })
    );
    vi.mocked(handleSearchProducts).mockResolvedValueOnce({
      total: 2,
      products: ['MacBook Air M1', 'MacBook Air M2'].map((name, index) => ({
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
      })),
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
    ['Is a black laptop in stock?', 'Black Tablet', 'Tablets', 'Black Laptop'],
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
  expect(await mismatch.text()).toContain('couldn’t verify a matching item');
  expect(generateText).not.toHaveBeenCalled();
});
