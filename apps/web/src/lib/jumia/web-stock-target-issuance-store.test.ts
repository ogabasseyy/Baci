import { afterEach, expect, it, vi } from 'vitest';
import { reserveJumiaRequestSlot } from './jumia-quota-client';
import { sendJumiaSingleHttpsAttempt } from './jumia-single-https-attempt';
import { issueJumiaStockTargetBatch } from './web-stock-target-issuance-store';

vi.mock('@/env', () => ({}));
vi.mock('./jumia-quota-client', () => ({ reserveJumiaRequestSlot: vi.fn() }));
vi.mock('./jumia-single-https-attempt', () => ({
  sendJumiaSingleHttpsAttempt: vi.fn(),
}));
const reserve = vi.mocked(reserveJumiaRequestSlot);
const send = vi.mocked(sendJumiaSingleHttpsAttempt);
const id = (n: number) =>
  `34700000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const shopId = id(1);
const observationId = id(2);
const lookupId = id(3);
const mappingId = id(4);
const merchantId = id(5);
const integrationId = id(6);
const grantId = id(7);
const productSetSid = id(8);
const variationSid = id(9);
const batchId = id(10);
const leaseId = id(11);
const marketplace = { marketplaceKey: 'jumia-ng', countryCode: 'NG' };
const sellerSku = ' Écran/L+新 ';
const origin = 'https://vendor-api-staging.jumia.com';
const productsUrl = `${origin}/catalog/products?shopId=${shopId}&sellerSku=+%C3%89cran%2FL%2B%E6%96%B0+&size=100`;
const stockUrl = `${origin}/catalog/stock?productSids=${variationSid}&size=100`;
const businessClients = [
  {
    code: 'jumia-ng',
    countryCode: 'NG',
    status: 'ACTIVE',
    qc: { status: 'APPROVED' },
  },
];
const product = {
  id: productSetSid,
  shop: { id: shopId },
  variations: [{ id: variationSid, sellerSku, businessClients }],
};
const detail = {
  id: variationSid,
  sellerSku,
  globalStock: 7,
  lastStockUpdatedAt: '2026-10-01T12:00:00Z',
};
const reply = (url: string) =>
  Object.defineProperty(
    Response.json({
      products: [url === productsUrl ? product : detail],
      isLastPage: true,
    }),
    'url',
    { value: url }
  );
const committed = <T>(value: T) => ({ status: 'committed', value });
const calls = (...mocks: { mock: { calls: unknown[] } }[]) =>
  mocks.map((fn) => fn.mock.calls.length);
function alterReceipt<T extends { scope: object }>(
  raw: T,
  patch: Record<string, unknown> | null
) {
  return patch === null
    ? raw
    : committed({
        ...raw,
        ...patch,
        scope: { ...raw.scope, ...(patch.scope as object | undefined) },
      });
}
function fixture(oauth = false) {
  vi.resetAllMocks();
  const caller = new AbortController();
  const start = Date.now();
  const scope = {
    environment: 'staging' as const,
    merchantId,
    integrationId,
    shopId,
    grantRevision: '9007199254740993',
    ...(oauth
      ? { connectionType: 'oauth' as const, familyId: grantId }
      : {
          connectionType: 'self_authorization' as const,
          authorizationId: grantId,
          ...marketplace,
        }),
  };
  const observation = {
    leaseId: observationId,
    scope,
    shopId,
    orderCountries: ['NG'],
    stockMarketplace: marketplace,
    observedAt: start - 1,
    expiresAt: start + 6000,
  };
  const target = { observationId, sellerSku, scope, marketplace };
  const lookup = {
    ...target,
    purpose: 'stock-target-read',
    lookupId,
    expiresAt: start + 5000,
  };
  const proofExpiresAt = start + 4000;
  const provisional = {
    status: 'provisional',
    batchId,
    leaseId,
    proofId: lookupId,
    scope,
    authorityId: grantId,
    proofExpiresAt,
    expiresAt: proofExpiresAt + 30_000,
    frameSha256: 'f'.repeat(64),
  };
  const db = () => vi.fn<(...args: unknown[]) => Promise<unknown>>();
  const open = db().mockResolvedValue(committed(lookup));
  const issue = db().mockResolvedValue(committed(provisional));
  const loadCredential = vi.fn().mockResolvedValue({
    scope,
    accessToken: 'synthetic-token',
    tokenExpiresAt: proofExpiresAt,
  });
  const firstConsume = vi.fn(() => true);
  const secondConsume = vi.fn(() => true);
  reserve
    .mockResolvedValueOnce({ consume: firstConsume })
    .mockResolvedValueOnce({ consume: secondConsume });
  send.mockImplementation(async (url) => {
    expect(firstConsume).toHaveBeenCalledTimes(1);
    expect(secondConsume).toHaveBeenCalledTimes(url === productsUrl ? 0 : 1);
    return reply(url);
  });
  const isCurrent = vi.fn(() => true);
  const selected = { ...target, mappingId, isCurrent };
  const input = {
    selected,
    observation,
    loadCredential,
    signal: caller.signal,
    store: { open_stock_target_lookup: open, issue_stock_target_batch: issue },
  };
  return { caller, input, open, issue, lookup, provisional };
}
afterEach(() => vi.useRealTimers());
it.each([
  false,
  true,
])('commits after two separately metered reads (OAuth: %s)', async (oauth) => {
  const f = fixture(oauth);
  const { scope } = f.input.selected;
  const { proofExpiresAt } = f.provisional;
  const signal = expect.any(AbortSignal);
  const ack = Promise.withResolvers<unknown>();
  f.open.mockReturnValueOnce(ack.promise);
  const work = issueJumiaStockTargetBatch(f.input);
  expect(f.open).toHaveBeenCalledExactlyOnceWith(
    {
      p_observation: observationId,
      p_mapping: mappingId,
      p_scope: scope,
    },
    signal
  );
  expect(f.input.loadCredential).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  ack.resolve(committed(f.lookup));
  expect(await work).toEqual({
    status: 'issued',
    batchId,
    proofId: lookupId,
    proofExpiresAt,
  });
  expect(f.input.loadCredential).toHaveBeenCalledExactlyOnceWith(
    f.lookup,
    signal
  );
  expect(reserve).toHaveBeenCalledTimes(2);
  expect(send.mock.calls.map(([url, init]) => [url, init?.method])).toEqual([
    [productsUrl, 'GET'],
    [stockUrl, 'GET'],
  ]);
  expect(f.issue).toHaveBeenCalledExactlyOnceWith(
    {
      p_evidence: {
        kind: 'stock-target-read-correlation',
        lookupId,
        observationId,
        sellerSku,
        marketplace,
        scope,
        productSetSid,
        variationSid,
        observedAt: expect.any(Number),
        expiresAt: proofExpiresAt,
      },
    },
    signal
  );
});
it.each<[string, Record<string, unknown> | null]>([
  ['bare SQL', null],
  ['wrong observation', { observationId: id(90) }],
  ['reused observation nonce', { lookupId: observationId }],
  ['wrong seller SKU', { sellerSku: sellerSku.trim() }],
  ['wrong marketplace', { marketplace: { ...marketplace, countryCode: 'GH' } }],
  ['wrong grant revision', { scope: { grantRevision: '1' } }],
  ['expiry beyond observation', { expiresAt: Number.MAX_SAFE_INTEGER }],
  ['cleared deadline', { expiresAt: 1 }],
])('does not load credentials or retry after %s', async (_name, patch) => {
  const f = fixture();
  f.open.mockResolvedValueOnce(alterReceipt(f.lookup, patch));
  expect(await issueJumiaStockTargetBatch(f.input)).toBeNull();
  expect(calls(f.open, f.input.loadCredential, reserve, f.issue)).toEqual([
    1, 0, 0, 0,
  ]);
});
it.each<[string, Record<string, unknown> | null]>([
  ['bare provisional', null],
  ['wrong proof', { proofId: id(90) }],
  ['wrong grant', { authorityId: id(90) }],
  ['wrong scope', { scope: { merchantId: id(90) } }],
  ['earlier proof expiry', { proofExpiresAt: 1, expiresAt: 30_001 }],
  ['bad lease expiry', { expiresAt: 1 }],
  ['additional send field', { send: true }],
  ['invalid digest', { frameSha256: 'nope' }],
])('holds after metered reads when issue ACK has %s', async (_name, patch) => {
  const f = fixture(true);
  f.issue.mockResolvedValueOnce(alterReceipt(f.provisional, patch));
  expect(await issueJumiaStockTargetBatch(f.input)).toBeNull();
  expect(calls(f.open, f.issue, send)).toEqual([1, 1, 2]);
});
it.each([
  'open',
  'issue',
] as const)('does not retry after lost committed %s ACK', async (stage) => {
  const f = fixture();
  f[stage].mockRejectedValueOnce(new Error('commit acknowledgement lost'));
  expect(await issueJumiaStockTargetBatch(f.input)).toBeNull();
  expect(calls(f.open, f.issue, send)).toEqual(
    stage === 'open' ? [1, 0, 0] : [1, 1, 2]
  );
});
it.each([
  'caller',
  'deadline',
] as const)('releases a noncooperative open on %s and ignores its late commit', async (stop) => {
  vi.useFakeTimers();
  const f = fixture();
  const ack = Promise.withResolvers<unknown>();
  f.open.mockReturnValueOnce(ack.promise);
  const work = issueJumiaStockTargetBatch(f.input);
  if (stop === 'caller') f.caller.abort();
  else await vi.advanceTimersByTimeAsync(6001);
  expect(await work).toBeNull();
  ack.resolve(committed(f.lookup));
  await Promise.resolve();
  expect(calls(f.open, f.input.loadCredential, send)).toEqual([1, 0, 0]);
});
it('releases a noncooperative issue at the credential deadline and handles late rejection', async () => {
  vi.useFakeTimers();
  const f = fixture();
  const started = Promise.withResolvers<void>();
  const ack = Promise.withResolvers<unknown>();
  f.issue.mockImplementationOnce(() => {
    started.resolve();
    return ack.promise;
  });
  const work = issueJumiaStockTargetBatch(f.input);
  await started.promise;
  await vi.advanceTimersByTimeAsync(4001);
  expect(await work).toBeNull();
  ack.reject(new Error('late issue rejection'));
  await Promise.resolve();
  expect(calls(f.open, f.issue, send)).toEqual([1, 1, 2]);
});

it('rechecks current mapping after the second GET and holds issuance', async () => {
  const f = fixture();
  const stockResponse = Promise.withResolvers<Response>();
  const started = Promise.withResolvers<void>();
  send
    .mockImplementationOnce(async (url) => reply(url))
    .mockImplementationOnce(() => {
      started.resolve();
      return stockResponse.promise;
    });
  const work = issueJumiaStockTargetBatch(f.input);
  await started.promise;
  f.input.selected.isCurrent.mockReturnValue(false);
  stockResponse.resolve(reply(stockUrl));
  expect(await work).toBeNull();
  expect(f.issue).not.toHaveBeenCalled();
});
