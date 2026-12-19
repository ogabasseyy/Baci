import { expect, it, vi } from 'vitest';
import { generateText, POST, routeState } from './route.test-support';
import { makeRequest } from './route-requests.test-support';

it('binds active and referenced cards without a broad product search', async () => {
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
  vi.mocked(fetch).mockResolvedValueOnce(
    Response.json({ action: 'stock', priority: null, subject: null })
  );
  vi.mocked(handleGetProductDetails).mockResolvedValueOnce(null);
  vi.mocked(handleSearchProducts).mockClear();
  await POST(
    makeRequest({
      messages: [
        {
          role: 'assistant',
          content: appendStorefrontChatCardContext('Your selection', [
            [{ id, name }],
          ]),
        },
        { role: 'user', content: 'Is it available?' },
      ],
    })
  );
  expect(handleGetProductDetails).toHaveBeenCalledWith(
    { productId: id },
    expect.objectContaining({ merchantId: routeState.mockTenant.merchantId }),
    expect.any(AbortSignal),
    'throw'
  );
  expect(handleSearchProducts).not.toHaveBeenCalled();

  const secondId = 'eeeeeeee-2222-4222-8222-222222222222';
  const firstCard = { id, name, focused: true };
  const secondCard = { id: secondId, name: 'MacBook Pro M3' };
  for (const [question, items, wanted] of [
    ['Is this available?', [firstCard], id],
    ['Is it available under USD 500?', [firstCard], id],
    ['Is that available under USD 500?', [firstCard], id],
    ['How much is it in black under USD 500?', [firstCard], id],
    ['How much is the second one?', [firstCard, secondCard], secondId],
    [
      'How much is the second one under USD 500?',
      [firstCard, secondCard],
      secondId,
    ],
    ['Is the second one available?', [{ id, name }, secondCard], secondId],
    ['How much is the first one?', [{ id, name }, secondCard], id],
    ['How much is the second one?', [firstCard], null],
    ['How much are both?', [firstCard, secondCard], null],
    ['How much are they under USD 500?', [firstCard, secondCard], null],
    ['How much is each?', [firstCard, secondCard], null],
  ] as const) {
    const card = {
      role: 'assistant',
      content: appendStorefrontChatCardContext('Your selection', [[...items]]),
    };
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({ action: 'stock', priority: null, subject: null })
    );
    vi.mocked(handleGetProductDetails).mockClear().mockResolvedValueOnce(null);
    vi.mocked(handleSearchProducts).mockClear();
    const original = { role: 'user', content: question };
    const first = await POST(makeRequest({ messages: [card, original] }));
    if (question.includes('USD')) {
      const token = first.headers.get('x-baci-shopping-state');
      expect(token).toMatch(/^ek1/);
      const answer = makeRequest({
        messages: [
          original,
          { role: 'assistant', content: await first.text() },
          { role: 'user', content: '₦400,000' },
        ],
      });
      answer.headers.set('x-baci-shopping-state', String(token));
      await POST(answer);
    }
    if (!wanted) {
      expect.soft(handleGetProductDetails, question).not.toHaveBeenCalled();
      expect.soft(handleSearchProducts, question).not.toHaveBeenCalled();
      continue;
    }
    expect.soft(handleGetProductDetails, question).toHaveBeenCalledWith(
      { productId: wanted },
      expect.objectContaining({
        merchantId: routeState.mockTenant.merchantId,
      }),
      expect.any(AbortSignal),
      'throw'
    );
    expect.soft(handleSearchProducts, question).not.toHaveBeenCalled();
  }
  expect(generateText).not.toHaveBeenCalled();
});
