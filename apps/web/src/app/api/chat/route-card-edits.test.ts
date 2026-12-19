import { expect, it, vi } from 'vitest';
import {
  catalogRpc,
  generateText,
  POST,
  routeState,
} from './route.test-support';
import { makeRequest } from './route-requests.test-support';

it('validates card option edits and corrects incompatible budgets', async () => {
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
  const name = 'MacBook Air M2';
  const { appendStorefrontChatCardContext } = await import(
    '@baci/shared/storefront'
  );
  const { handleGetProductDetails } = await import('@/ai/chat-tool-handlers');
  const id = 'eeeeeeee-1111-4111-8111-111111111111';
  const firstCard = { id, name, focused: true };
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
      vi.mocked(handleGetProductDetails).mockReset().mockResolvedValueOnce({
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
      let answer = await POST(makeRequest({ messages: [card, question] }));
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
  expect(generateText).not.toHaveBeenCalled();
});
