import { expect, it, vi } from 'vitest';
import {
  catalogRpc,
  generateText,
  POST,
  routeState,
} from './route.test-support';
import { makeRequest } from './route-requests.test-support';

it('verifies clothing finishes and footwear sizes across merchant offers', async () => {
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
    ['Is the New Balance 550 available in size 42 and colour black?', true, 1],
    ['Is the New Balance 550 available in color black and size 42?', true, 1],
    ['Is the New Balance 550 available in size 42 and colour black?', false, 0],
    ['Is the New Balance 550 available in size 43 and colour black?', false, 1],
    ['Is the New Balance 550 available in size 42 and colour red?', false, 1],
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
      expect.soft(reply).not.toMatch(/in-stock option|47,?000|New Balance 550/);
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
  expect(generateText).not.toHaveBeenCalled();
});
