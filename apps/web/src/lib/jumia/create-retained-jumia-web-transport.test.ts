import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createRetainedJumiaWebTransport,
  type RetainedJumiaWebScope,
} from './create-retained-jumia-web-transport';
import type { JumiaRetainedRequestMethod as Method } from './jumia-retained-transport';

const connection = {
  integrationId: 'int',
  merchantId: 'merchant',
  shopId: 'shop',
  countryCode: 'NG',
  marketplaceKey: 'jumia-ng',
  environment: 'production' as const,
};
function harness(scope: RetainedJumiaWebScope, expiry = Date.now() + 60_000) {
  const controller = new AbortController();
  const consume = vi.fn(() => true);
  const reserve = vi.fn(async (_o: { isCurrent: () => boolean }) => ({
    consume,
  }));
  const send = vi.fn(async (_url: string, _init: RequestInit) =>
    Response.json({ ok: true })
  );
  const options = {
    scope,
    environment: 'production',
    signal: controller.signal,
    reserve,
    send,
  };
  const perform = createRetainedJumiaWebTransport(connection, expiry, options);
  return { controller, reserve, consume, send, options, perform };
}
afterEach(() => vi.restoreAllMocks());

const calls: [RetainedJumiaWebScope, Method, string, unknown?][] = [
  ['categories', 'GET', '/catalog/categories?page=1'],
  ['brands', 'GET', '/catalog/brands?page=1'],
  ['attribute-set', 'GET', '/catalog/attribute-sets/attr'],
  ['product-preflight', 'GET', '/shops'],
  ['product-preflight', 'GET', '/catalog/brands?page=1'],
  ['product-preflight', 'GET', '/catalog/categories?page=1'],
  ['product-preflight', 'GET', '/catalog/attribute-sets/attr'],
  ['product-import', 'GET', '/shops'],
  ['product-import', 'GET', '/catalog/products?shopId=shop'],
  ['product-export', 'GET', '/shops'],
  ['product-export', 'POST', '/feeds/products/create', { shopId: 'shop' }],
  ['product-feed-status', 'GET', '/feeds/feed-id'],
  ['product-stock', 'GET', '/shops'],
  ['product-stock', 'GET', '/feeds/feed-id'],
  ['product-stock', 'POST', '/feeds/products/stock', {}],
  ['product-update', 'GET', '/shops'],
  ['product-update', 'POST', '/feeds/products/status', {}],
  ['product-update', 'POST', '/feeds/products/price', {}],
  ['manual-orders', 'GET', '/orders?shopId=shop&country=NG'],
  ['manual-orders', 'GET', '/orders/items?orderId=a'],
  ['order-items', 'GET', '/orders/items?orderId=a'],
  ['actions', 'GET', '/orders/items?orderId=a'],
  ['actions', 'GET', '/orders/shipment-providers?orderItemId=i'],
  ['actions', 'POST', '/v2/orders/pack', {}],
  ['actions', 'POST', '/orders/ready-to-ship', {}],
  ['actions', 'PUT', '/orders/cancel', {}],
  ['actions', 'POST', '/orders/print-labels', {}],
  [
    'consignment-stock',
    'GET',
    '/consignment-stock?sku=s&businessClientCode=jumia-ng',
  ],
  [
    'consignment-create',
    'POST',
    '/consignment-order',
    { shopId: 'shop', businessClientCode: 'jumia-ng' },
  ],
  ['consignment-update', 'PATCH', '/consignment-order/number', {}],
];
describe('bound retained Web operations', () => {
  it.each(
    calls
  )('admits one physical call for %s %s %s', async (scope, method, path, body) => {
    const { perform, consume, reserve, send } = harness(scope);
    await expect(
      perform(method, path, 'synthetic', undefined, body)
    ).resolves.toEqual({ ok: true });
    expect(consume).toHaveBeenCalledOnce();
    expect(reserve).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledExactlyOnceWith(
      `https://vendor-api.jumia.com${path}`,
      expect.objectContaining({ method, redirect: 'error', cache: 'no-store' })
    );
  });
  const denials: typeof calls = [
    ['categories', 'GET', '/shops'],
    ['product-stock', 'POST', '/feeds/products/create', { shopId: 'shop' }],
    ['product-feed-status', 'GET', '/feeds/%2eid'],
    ['manual-orders', 'GET', '/orders?country=NG'],
    ['manual-orders', 'GET', '/orders?shopId=shop'],
    ['product-import', 'GET', '/catalog/products?status=ACTIVE'],
    ['product-export', 'POST', '/feeds/products/create', { shopId: 'other' }],
    [
      'consignment-create',
      'POST',
      '/consignment-order',
      { shopId: 'other', businessClientCode: 'jumia-ng' },
    ],
    [
      'consignment-create',
      'POST',
      '/consignment-order',
      { shopId: 'shop', businessClientCode: 'jumia-gh' },
    ],
    [
      'consignment-stock',
      'GET',
      '/consignment-stock?sku=s&businessClientCode=jumia-gh',
    ],
    ['actions', 'GET', '/orders/items'],
    ['actions', 'GET', '/orders/shipment-providers'],
    ['order-items', 'GET', '/orders/items'],
  ];
  it.each(
    denials
  )('does not charge or send outside scope %s %s %s', async (scope, method, path, body) => {
    const { perform, reserve, send } = harness(scope);
    await expect(
      perform(method, path, 'synthetic', undefined, body)
    ).rejects.toMatchObject({ phase: 'not-sent' });
    expect(reserve).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
  it('classifies an oversize serialized write as not sent, before permit or wire', async () => {
    const { perform, reserve, send } = harness('product-export');
    await expect(
      perform('POST', '/feeds/products/create', 'synthetic', undefined, {
        shopId: 'shop',
        data: 'é'.repeat(262_145),
      })
    ).rejects.toMatchObject({ phase: 'not-sent', reason: 'input' });
    expect(reserve).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
  it.each([
    'abort',
    'expiry',
    'rolled-back clock',
  ])('closes the actual quota fence on %s while reserving', async (failure) => {
    const expiry = Date.now() + 60_000;
    const { perform, reserve, controller, send } = harness('brands', expiry);
    const lateConsume = vi.fn(() => true);
    reserve.mockImplementationOnce(async ({ isCurrent }) => {
      expect(isCurrent()).toBe(true);
      if (failure === 'abort') controller.abort();
      else
        vi.spyOn(Date, 'now').mockReturnValue(
          failure === 'expiry' ? expiry : expiry - 120_000
        );
      expect(isCurrent()).toBe(false);
      return { consume: lateConsume };
    });
    await expect(
      perform('GET', '/catalog/brands?page=1', 'synthetic')
    ).rejects.toMatchObject({ phase: 'not-sent' });
    expect(lateConsume).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
  it.each([
    401, 421, 307, 429,
  ])('preserves attempted status on %i without replay', async (status) => {
    const { perform, reserve, send } = harness('product-export');
    send.mockResolvedValueOnce(
      new Response('synthetic-private-body', { status })
    );
    await expect(
      perform('POST', '/feeds/products/create', 'synthetic', undefined, {
        shopId: 'shop',
      })
    ).rejects.toMatchObject({
      phase: 'attempted',
      reason: 'upstream',
      upstreamStatus: status,
    });
    expect(send).toHaveBeenCalledOnce();
    expect(reserve).toHaveBeenCalledOnce();
  });
  it('does not accept HTTP 206 as complete metadata even with a valid JSON body', async () => {
    const { perform, send } = harness('categories');
    send.mockResolvedValueOnce(
      Response.json({ categories: [] }, { status: 206 })
    );
    await expect(
      perform('GET', '/catalog/categories?page=1', 'synthetic')
    ).rejects.toMatchObject({ phase: 'attempted', reason: 'malformed' });
  });
});
