import { generateKeyPairSync } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { generateText, POST, routeState } from './route.test-support';
import { makeRequest, row } from './route-requests.test-support';

it.each([
  'auto',
  'gemini',
] as const)('keeps real listing keys on a %s merchant and refuses a foreign checkpoint', async (provider) => {
  routeState.chatProvider = provider;
  if (!routeState.mockTenant) throw Error('Missing merchant');
  routeState.mockTenant.merchantId = crypto.randomUUID();
  const { privateKey } = generateKeyPairSync('ed25519');
  vi.stubEnv(
    'EKAETTE_PRIVATE_SIGNING_KEY',
    privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')
  );
  const frame = (action: string, subject: string | null) =>
    Response.json({ action, subject, priority: 'value' });
  const interpret = vi
    .fn()
    .mockResolvedValueOnce(frame('compare', null))
    .mockResolvedValueOnce(frame('price', 'second'))
    .mockResolvedValueOnce(frame('stock', 'second'));
  vi.stubGlobal('fetch', interpret);
  const { handleGetProductDetails, handleSearchProducts } = await import(
    '@/ai/chat-tool-handlers'
  );
  const air = { ...row, category: 'Tablets', name: 'iPad Air', price: 400000 };
  const pro = {
    ...air,
    id: crypto.randomUUID(),
    name: 'iPad Pro',
    price: 500000,
  };
  vi.mocked(handleSearchProducts).mockResolvedValue({
    products: [pro, air],
    total: 2,
  });
  const send = async (content: string, previous?: string) => {
    const request = makeRequest({ messages: [{ role: 'user', content }] });
    if (previous) request.headers.set('x-baci-shopping-state', previous);
    return POST(request);
  };
  const start = await send('Compare iPad Air and iPad Pro');
  const receipt = start.headers.get('x-baci-shopping-state');
  expect(await start.text()).toContain('100,000');
  expect(receipt).toMatch(/^ek1\./);
  vi.mocked(handleGetProductDetails).mockResolvedValueOnce({
    ...pro,
    price: 490000,
  });
  const result = await send(
    'What does the second one cost?',
    receipt ?? undefined
  );
  expect(await result.text()).toContain('490,000');
  expect(handleGetProductDetails).toHaveBeenCalledWith(
    { productId: pro.id },
    expect.objectContaining({ merchantId: routeState.mockTenant.merchantId }),
    expect.anything(),
    'throw'
  );
  expect(generateText).not.toHaveBeenCalled();
  expect(interpret).toHaveBeenCalledTimes(2);
  routeState.mockTenant.merchantId = crypto.randomUUID();
  vi.mocked(handleGetProductDetails).mockClear();
  const foreign = await send(
    'Can I still get the second one?',
    receipt ?? undefined
  );
  expect(await foreign.text()).not.toContain('iPad Pro');
  expect(handleGetProductDetails).not.toHaveBeenCalled();
});

it('reuses the merchant connector in Chatwoot and checks a saved choice within the correct thread', async () => {
  const { tryChatwootPhoneShopping } = await import(
    '@/lib/ekaette-shopping/try-chatwoot-phone-shopping'
  );
  if (!routeState.mockTenant) throw Error('missing tenant');
  const tenant = {
    ...routeState.mockTenant,
    merchantSlug: 'another-store',
    merchantId: crypto.randomUUID(),
  };
  const { privateKey } = generateKeyPairSync('ed25519');
  vi.stubEnv(
    'EKAETTE_PRIVATE_SIGNING_KEY',
    privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')
  );
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ action: 'compare', priority: 'value', subject: null })
      )
      .mockImplementation(async () =>
        Response.json({ action: 'price', priority: null, subject: 'first' })
      )
  );
  const { handleGetProductDetails, handleSearchProducts } = await import(
    '@/ai/chat-tool-handlers'
  );
  const air = {
    ...row,
    category: 'Laptops',
    name: 'MacBook Air M2',
    price: 400000,
  };
  const pro = {
    ...air,
    id: crypto.randomUUID(),
    name: 'MacBook Pro M3',
    price: 500000,
  };
  vi.mocked(handleSearchProducts).mockResolvedValue({
    products: [pro, air],
    total: 2,
  });
  const params = {
    tenant,
    deadlineMs: Date.now() + 10000,
    conversationId: 123,
    viewOnly: true,
  };
  const first = await tryChatwootPhoneShopping({
    ...params,
    history: [],
    question: 'Compare MacBook Air M2 and MacBook Pro M3',
  });
  if (!first?.ok || !first.shoppingState?.checkpoint)
    throw Error('no saved Chatwoot shortlist');
  expect(first.cards?.map((card) => card.name)).toEqual([air.name, pro.name]);
  const next = {
    ...params,
    history: [
      {
        role: 'assistant' as const,
        content: first.reply.reply,
        shoppingState: first.shoppingState,
      },
    ],
    question: 'How much is the first one?',
  };
  vi.mocked(handleGetProductDetails).mockResolvedValueOnce({
    ...air,
    price: 390000,
  });
  const resumed = await tryChatwootPhoneShopping(next);
  expect(resumed?.ok && resumed.reply.reply).toContain('390,000');
  expect(
    await tryChatwootPhoneShopping({ ...next, conversationId: 321 })
  ).toBeNull();
  expect(handleGetProductDetails).toHaveBeenCalledTimes(1);
});

it('restores a non-phone catalogue lookup for an ordinal follow-up on the general recovery path', async () => {
  routeState.chatProvider = 'gemini';
  if (!routeState.mockTenant) throw Error('missing tenant');
  routeState.mockTenant.merchantId = crypto.randomUUID();
  const { privateKey } = generateKeyPairSync('ed25519');
  vi.stubEnv(
    'EKAETTE_PRIVATE_SIGNING_KEY',
    privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')
  );
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ action: 'price', priority: null, subject: null })
      )
      .mockResolvedValueOnce(
        Response.json({ action: 'stock', priority: null, subject: 'first' })
      )
  );
  const { handleGetProductDetails, handleSearchProducts } = await import(
    '@/ai/chat-tool-handlers'
  );
  const air = { ...row, category: 'Tablets', name: 'iPad Air', price: 400000 };
  vi.mocked(handleSearchProducts).mockResolvedValue({
    products: [air],
    total: 1,
  });
  const start = await POST(
    makeRequest({
      messages: [{ role: 'user', content: 'How much is iPad Air?' }],
    })
  );
  const receipt = start.headers.get('x-baci-shopping-state');
  expect(await start.text()).toContain('iPad Air');
  expect(receipt).toMatch(/^ek1\./);
  vi.mocked(handleGetProductDetails).mockResolvedValueOnce({
    ...air,
    stock: 0,
  });
  const next = makeRequest({
    messages: [{ role: 'user', content: 'Is the first one in stock?' }],
  });
  next.headers.set('x-baci-shopping-state', String(receipt));
  expect(await (await POST(next)).text()).toContain(
    'couldn’t confirm availability'
  );
});

it('returns a store-attested outage if the comparison inventory cannot be read', async () => {
  if (!routeState.mockTenant) throw Error('Missing tenant');
  routeState.mockTenant.merchantId = crypto.randomUUID();
  const { SANTA_MERCHANT_SLUG_HEADER } = await import(
    '@/lib/agentic/santa-merchant-slug-header'
  );
  const { handleSearchProducts } = await import('@/ai/chat-tool-handlers');
  const { privateKey } = generateKeyPairSync('ed25519');
  vi.stubEnv(
    'EKAETTE_PRIVATE_SIGNING_KEY',
    privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({ action: 'compare', subject: null, priority: 'value' })
    )
  );
  vi.mocked(handleSearchProducts).mockRejectedValue(
    new Error('catalogue error')
  );
  const response = await POST(
    makeRequest({
      messages: [{ role: 'user', content: 'Compare iPad Air and iPad Pro' }],
    })
  );
  expect(response.status).toBe(200);
  expect(response.headers.get(SANTA_MERCHANT_SLUG_HEADER)).toBe(
    routeState.mockTenant.merchantSlug
  );
  expect(response.headers.get('x-baci-chat-fallback')).toBe(
    'catalog_unavailable'
  );
  expect(generateText).not.toHaveBeenCalled();
});
