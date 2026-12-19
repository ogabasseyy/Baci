import { generateKeyPairSync } from 'node:crypto';
import { appendStorefrontChatCardContext } from '@baci/shared/storefront';
import { expect, it, vi } from 'vitest';
import { catalogRpc, POST, routeState } from './route.test-support';
import { makeRequest, row } from './route-requests.test-support';

it.each([
  'selected',
  'focused pronoun',
  'foreign',
  'sold out',
] as const)('checks the %s card configuration against the original merchant slot', async (kind) => {
  if (!routeState.mockTenant) throw Error('Missing tenant');
  routeState.mockTenant.merchantId = crypto.randomUUID();
  const { privateKey } = generateKeyPairSync('ed25519');
  vi.stubEnv(
    'EKAETTE_PRIVATE_SIGNING_KEY',
    privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')
  );
  const frame = (action: string, subject: string | null) =>
    Response.json({ action, subject, priority: 'value' });
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(frame('compare', null))
      .mockResolvedValueOnce(
        frame('price', kind === 'focused pronoun' ? null : 'second')
      )
      .mockResolvedValueOnce(frame('stock', 'second'))
  );
  const { handleSearchProducts, handleGetProductDetails } = await import(
    '@/ai/chat-tool-handlers'
  );
  const air = {
    ...row,
    id: crypto.randomUUID(),
    name: 'iPad Air',
    category: 'Tablets',
    price: 320000,
    brand: 'Apple',
    slug: 'air',
  };
  const pro = {
    ...air,
    id: crypto.randomUUID(),
    name: 'iPad Pro',
    price: 450000,
    has_variants: true,
    slug: 'pro',
  };
  vi.mocked(handleSearchProducts).mockResolvedValue({
    products: [air, pro],
    total: 2,
  });
  vi.mocked(handleGetProductDetails).mockResolvedValue(pro);
  const variants = ['256GB', '512GB'].map((storage, i) => ({
    id: crypto.randomUUID(),
    product_id: pro.id,
    attributes: { storage },
    price_override: i ? 590000 : 450000,
    stock_quantity: i && kind === 'sold out' ? 0 : 2,
  }));
  catalogRpc.mockResolvedValue({ data: variants, count: 2, error: null });
  const response = await POST(
    makeRequest({
      messages: [{ role: 'user', content: 'Compare iPad Air and iPad Pro' }],
    })
  );
  const saved = response.headers.get('x-baci-shopping-state');
  expect(saved).toMatch(/^ek1/);
  const selected = {
    id: pro.id,
    name: pro.name,
    focused: true,
    variantId: kind === 'foreign' ? crypto.randomUUID() : variants[1].id,
  };
  const content = appendStorefrontChatCardContext('Here are the prices', [
    [{ id: air.id, name: air.name }, selected],
  ]);
  const request = makeRequest({
    messages: [
      { role: 'assistant', content },
      {
        role: 'user',
        content:
          kind === 'focused pronoun'
            ? 'How much is it?'
            : 'How much is the second one?',
      },
    ],
  });
  request.headers.set('x-baci-shopping-state', String(saved));
  const quote = await POST(request);
  const answer = await quote.text();
  expect(answer).not.toContain('450,000');
  if (kind === 'foreign' || kind === 'sold out') {
    expect(answer).not.toContain('590,000');
    expect(answer).toContain('couldn’t confirm availability');
    return;
  }
  expect(answer).toContain('590,000');
  const follow = makeRequest({
    messages: [{ role: 'user', content: 'Is the second one in stock?' }],
  });
  follow.headers.set(
    'x-baci-shopping-state',
    String(quote.headers.get('x-baci-shopping-state'))
  );
  expect(await (await POST(follow)).text()).toContain('590,000');
});
