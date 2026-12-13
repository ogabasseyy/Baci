import { afterEach, expect, it, vi } from 'vitest';
import { reserveJumiaRequestSlot } from './jumia-quota-client';
import { sendJumiaSingleHttpsAttempt } from './jumia-single-https-attempt';
import { readJumiaStockTargetCorrelation } from './web-stock-target-proof';

vi.mock('@/env', () => ({}));
vi.mock('./jumia-quota-client', () => ({ reserveJumiaRequestSlot: vi.fn() }));
vi.mock('./jumia-single-https-attempt', () => ({
  sendJumiaSingleHttpsAttempt: vi.fn(),
}));
const reserve = vi.mocked(reserveJumiaRequestSlot);
const send = vi.mocked(sendJumiaSingleHttpsAttempt);
const id = (n: number) =>
  `42700000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const shopId = id(1);
const productSetSid = id(2);
const variationSid = id(3);
const observationId = id(4);
const lookupId = id(5);
const sellerSku = ' Écran/L+新 ';
const market = { marketplaceKey: 'jumia-ng', countryCode: 'NG' } as const;
const scope = {
  ...market,
  environment: 'staging',
  merchantId: id(6),
  integrationId: id(7),
  shopId,
  grantRevision: '9007199254740993',
  connectionType: 'self_authorization',
  authorizationId: id(8),
} as const;
const origin = 'https://vendor-api-staging.jumia.com';
const productsUrl = `${origin}/catalog/products?shopId=${shopId}&sellerSku=+%C3%89cran%2FL%2B%E6%96%B0+&size=100`;
const stockUrl = `${origin}/catalog/stock?productSids=${variationSid}&size=100`;
const client = {
  code: market.marketplaceKey,
  countryCode: 'NG',
  status: 'ACTIVE',
  qc: { status: 'APPROVED' },
};
const unlisted = {
  ...client,
  code: 'jumia-gh',
  name: 'Jumia',
  countryName: 'Ghana',
  countryCode: 'GH',
  status: 'DELETED',
  sku: null,
  visible: false,
  visibleUpdatedAt: null,
  qc: { status: 'REJECTED' },
  price: { value: null, salePrice: null },
};
const variation = {
  id: variationSid,
  sellerSku,
  businessClients: [client, unlisted],
};
const product = {
  id: productSetSid,
  shop: { id: shopId },
  variations: [variation],
};
const cataloguePage = {
  products: [product],
  isLastPage: true,
  nextToken: null,
};
const stock = {
  id: variationSid,
  sellerSku,
  globalStock: 7,
  lastStockUpdatedAt: '2026-10-01T12:00:00Z',
};
const stockPage = { products: [stock], isLastPage: true };
function reply(body: unknown, url: string, options?: ResponseInit) {
  return Object.defineProperty(Response.json(body, options), 'url', {
    value: url,
  });
}

function setup() {
  vi.resetAllMocks();
  const caller = new AbortController();
  const t = Date.now();
  const isCurrent = vi.fn(() => true);
  const input = {
    selection: {
      purpose: 'stock-target-read' as const,
      lookupId,
      observationId,
      scope,
      sellerSku,
      marketplace: market,
      expiresAt: t + 8000,
      isCurrent,
    },
    credential: {
      scope,
      accessToken: 'synthetic-token',
      tokenExpiresAt: t + 7000,
    },
    observation: {
      leaseId: observationId,
      scope,
      shopId,
      orderCountries: ['NG'],
      stockMarketplace: market,
      observedAt: t - 1,
      expiresAt: t + 6000,
    },
    signal: caller.signal,
  };
  const consume = vi.fn(() => true);
  reserve.mockResolvedValue({ consume });
  send.mockImplementation(async (url) =>
    reply(url === productsUrl ? cataloguePage : stockPage, url)
  );
  return { caller, input, consume, isCurrent };
}
afterEach(() => vi.useRealTimers());
it('returns only read correlation after separate metered catalog and stock GETs', async () => {
  const { input, consume, isCurrent } = setup();
  send.mockImplementation(async (url) => {
    expect(consume).toHaveBeenCalledTimes(url === productsUrl ? 1 : 2);
    return reply(url === productsUrl ? cataloguePage : stockPage, url);
  });
  const correlation = await readJumiaStockTargetCorrelation(input);
  expect(correlation).toEqual({
    kind: 'stock-target-read-correlation',
    lookupId,
    observationId,
    scope,
    sellerSku,
    marketplace: market,
    productSetSid,
    variationSid,
    observedAt: expect.any(Number),
    expiresAt: input.observation.expiresAt,
  });
  expect(isCurrent).toHaveBeenCalledWith(
    expect.objectContaining({ lookupId, observationId, scope, sellerSku })
  );
  expect(reserve).toHaveBeenCalledTimes(2);
  expect(send.mock.calls.map(([url]) => url)).toEqual([productsUrl, stockUrl]);
  for (const [, init] of send.mock.calls) {
    expect(init).toMatchObject({
      method: 'GET',
      redirect: 'error',
      cache: 'no-store',
    });
    expect(init?.body).toBeUndefined();
    expect(new Headers(init?.headers).get('authorization')).toBe(
      'Bearer synthetic-token'
    );
  }
  expect(Object.isFrozen(correlation)).toBe(true);
});
it.each([
  ['unsealed stock scope', { stockMarketplace: null }],
  ['another shop', { shopId: id(33) }],
  ['another observation', { leaseId: id(33) }],
  ['older grant', { scope: { ...scope, grantRevision: '1' } }],
  ['expired observation', { expiresAt: 1 }],
  ['wrong country', { stockMarketplace: { ...market, countryCode: 'GH' } }],
])('holds %s before reserving quota', async (_name, delta) => {
  const { input } = setup();
  expect(
    await readJumiaStockTargetCorrelation({
      ...input,
      observation: { ...input.observation, ...delta },
    })
  ).toBeNull();
  expect(reserve).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

it('does not use a bearer from another authorization even when its revision agrees', async () => {
  const { input } = setup();
  expect(
    await readJumiaStockTargetCorrelation({
      ...input,
      credential: {
        ...input.credential,
        scope: { ...scope, authorizationId: id(99) },
      },
    })
  ).toBeNull();
  expect(reserve).not.toHaveBeenCalled();
});
function catalogueWith(...variations: (typeof variation)[]) {
  return { ...cataloguePage, products: [{ ...product, variations }] };
}

it.each([
  ['nonterminal', { ...cataloguePage, isLastPage: false, nextToken: 'next' }],
  ['contradictory cursor', { ...cataloguePage, nextToken: 'next' }],
  ['unexpected metadata', { ...cataloguePage, continuation: true }],
  [
    'filtered other shop',
    { ...cataloguePage, products: [{ ...product, shop: { id: id(33) } }] },
  ],
  ['trimmed SKU', catalogueWith({ ...variation, sellerSku: sellerSku.trim() })],
  [
    'duplicate exact SKU',
    catalogueWith(variation, { ...variation, id: id(41) }),
  ],
  [
    'reused SID',
    catalogueWith(variation, { ...variation, sellerSku: 'other' }),
  ],
  [
    'parent ID reused as variation',
    catalogueWith({ ...variation, id: productSetSid }),
  ],
])('holds %s catalog evidence without a second wire request', async (_name, page) => {
  const { input, consume } = setup();
  send.mockResolvedValueOnce(reply(page, productsUrl));
  expect(await readJumiaStockTargetCorrelation(input)).toBeNull();
  expect(consume).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledTimes(1);
});

it.each([
  { ...stockPage, products: [{ ...stock, id: productSetSid }] },
  { ...stockPage, products: [{ ...stock, sellerSku: sellerSku.trim() }] },
  { ...stockPage, products: [stock, stock] },
  { ...stockPage, isLastPage: false, nextToken: 'unread' },
])('requires an unambiguous exact catalog-stock corroboration %#', async (page) => {
  const { input, consume } = setup();
  send
    .mockResolvedValueOnce(reply(cataloguePage, productsUrl))
    .mockResolvedValueOnce(reply(page, stockUrl));
  expect(await readJumiaStockTargetCorrelation(input)).toBeNull();
  expect(consume).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenCalledTimes(2);
});

it.each<ResponseInit>([
  { status: 206 },
  { status: 201 },
  { status: 302 },
  { status: 404 },
  { headers: { 'content-type': 'text/plain' } },
  { headers: { 'content-range': 'bytes 0-3/10' } },
  { headers: { 'content-length': '1048577' } },
])('holds inconclusive HTTP response %o without retrying', async (options) => {
  const { input } = setup();
  send.mockResolvedValueOnce(reply(cataloguePage, productsUrl, options));
  expect(await readJumiaStockTargetCorrelation(input)).toBeNull();
  expect(send).toHaveBeenCalledTimes(1);
});

it('rejects a conflicting escaped-equivalent raw key before selecting an exact SKU', async () => {
  const { input } = setup();
  const raw = JSON.stringify(cataloguePage).replace(
    '"sellerSku":',
    String.raw`"seller\u0053ku":"other","sellerSku":`
  );
  const response = new Response(raw, {
    headers: { 'content-type': 'application/json' },
  });
  send.mockResolvedValueOnce(
    Object.defineProperty(response, 'url', { value: productsUrl })
  );
  expect(await readJumiaStockTargetCorrelation(input)).toBeNull();
  expect(send).toHaveBeenCalledTimes(1);
});

it('cannot dispatch the second request if quota is denied or the caller aborts', async () => {
  const denied = setup();
  reserve
    .mockResolvedValueOnce({ consume: denied.consume })
    .mockResolvedValueOnce(null);
  expect(await readJumiaStockTargetCorrelation(denied.input)).toBeNull();
  expect(send).toHaveBeenCalledTimes(1);
  const revoked = setup();
  send.mockImplementationOnce(async () => {
    revoked.caller.abort();
    return reply(cataloguePage, productsUrl);
  });
  expect(await readJumiaStockTargetCorrelation(revoked.input)).toBeNull();
  expect(send).toHaveBeenCalledTimes(1);
  expect(reserve).toHaveBeenCalledTimes(1);
});

it('returns held once the observation expires even if the wire never resolves', async () => {
  vi.useFakeTimers({
    toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout'],
  });
  const { input } = setup();
  send.mockImplementationOnce(() => new Promise(() => {}));
  const read = readJumiaStockTargetCorrelation(input);
  await vi.advanceTimersByTimeAsync(6001);
  expect(await read).toBeNull();
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
});
