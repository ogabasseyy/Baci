import { expect, it, vi } from 'vitest';
import { catalogRpc, routeState } from './route.test-support';
import { makeRequest, row } from './route-requests.test-support';

it('uses one deadline for an immediate and resumed merchant lookup', async () => {
  const { pendingMerchantLookup } = await import('./pending-merchant-lookup');
  const { handleSearchProducts } = await import('@/ai/chat-tool-handlers');
  if (!routeState.mockTenant) throw new Error('Missing tenant');
  const tenant = {
    ...routeState.mockTenant,
    merchantId: crypto.randomUUID(),
    currencyCode: 'NGN',
  };
  const { shoppingBrief } = await import(
    '@/lib/ekaette-shopping/shopping-evidence'
  );
  const question = 'How much is the linen dress?';
  const advice = { action: 'price', subject: null, priority: null } as const;
  const lookup = pendingMerchantLookup(tenant, () => 0);
  const prompt = 'Please give the amount in NGN';
  const token = await lookup.issue(question, prompt, undefined, advice);
  const request = makeRequest({});
  request.headers.set('x-baci-shopping-state', String(token));
  vi.mocked(handleSearchProducts).mockClear();
  const resume = await lookup.resume(request, [
    { role: 'user', content: question },
    { role: 'assistant', content: prompt },
    { role: 'user', content: '₦50000' },
  ]);
  expect(resume).toBeInstanceOf(Response);
  expect((resume as Response).headers.get('x-baci-chat-fallback')).toBe(
    'catalog_unavailable'
  );
  const direct = await lookup.resolve(
    request,
    question,
    shoppingBrief(question, 'NGN', advice)
  );
  expect(direct.headers.get('x-baci-chat-fallback')).toBe(
    'catalog_unavailable'
  );
  expect(handleSearchProducts).not.toHaveBeenCalled();
});

it('quotes the verified variant for each matching configurable listing', async () => {
  const { pendingMerchantLookup } = await import('./pending-merchant-lookup');
  const { handleSearchProducts } = await import('@/ai/chat-tool-handlers');
  const { shoppingBrief } = await import(
    '@/lib/ekaette-shopping/shopping-evidence'
  );
  if (!routeState.mockTenant) throw new Error('Missing tenant');
  const tenant = {
    ...routeState.mockTenant,
    merchantId: crypto.randomUUID(),
    currencyCode: 'NGN',
  };
  const question = 'How much is the linen dress?';
  const products = [
    row,
    {
      ...row,
      name: 'Lake Linen Dress',
      slug: 'lake-linen-dress',
      id: 'eeeeeeee-3333-4333-8333-333333333334',
    },
  ].map((item) => ({ ...item, has_variants: true }));
  vi.mocked(handleSearchProducts).mockResolvedValueOnce({
    total: 2,
    products,
  });
  catalogRpc.mockResolvedValueOnce({
    count: products.length,
    data: products.map((p, i) => ({
      id: String(i),
      product_id: p.id,
      attributes: { size: 'M' },
      price_override: i ? 55000 : 47000,
      stock_quantity: 2,
    })),
    error: null,
  });
  const lookup = pendingMerchantLookup(tenant, () => 3000);
  const answer = await lookup.resolve(
    makeRequest({}),
    question,
    shoppingBrief(question, 'NGN', {
      action: 'price',
      priority: null,
      subject: null,
    })
  );
  const text = await answer.text();
  expect(text).toMatch(/Sky Linen Dress[^\n]*47,?000/);
  expect(text).toMatch(/Lake Linen Dress[^\n]*55,?000/);
  expect(text).not.toMatch(/38,?000/);
});
