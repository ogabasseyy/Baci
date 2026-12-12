import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { stockReadTest } from './web-stock-read-transport.test-helpers';

vi.mock('@/env', () => ({
  getJumiaEnvironment: () => {
    throw new Error('Unexpected ambient Jumia environment');
  },
}));
vi.mock('./jumia-quota-client', () => ({ reserveJumiaRequestSlot: vi.fn() }));
vi.mock('./jumia-single-https-attempt', () => ({
  sendJumiaSingleHttpsAttempt: vi.fn(),
}));

const { feed, feedId, id, json, mapping, NOW, reserve, send, setup, work } =
  stockReadTest;

beforeEach(() => {
  reserve.mockReset();
  send.mockReset();
});
afterEach(() => vi.restoreAllMocks());

it.each([
  ['staging', 'https://vendor-api-staging.jumia.com', 'oauth'],
  ['production', 'https://vendor-api.jumia.com', 'self_authorization'],
] as const)('loads the exact credential and spends one permit at the fixed %s wire', async (environment, origin, connectionType) => {
  const selected = {
    ...work,
    scope: { ...work.scope, environment, connectionType },
  };
  const job = setup({ work: selected });
  expect(await job.run()).toBe('settled');
  expect(job.events).toEqual([
    'credential-loaded',
    'quota-reserved',
    'quota-consumed',
    'wire',
    'settle',
  ]);
  expect(job.loadCredential).toHaveBeenCalledExactlyOnceWith(
    selected,
    job.caller.signal
  );
  expect(send).toHaveBeenCalledExactlyOnceWith(`${origin}/feeds/${feedId}`, {
    method: 'GET',
    redirect: 'error',
    cache: 'no-store',
    headers: {
      authorization: 'Bearer synthetic-current-token',
      accept: 'application/json',
    },
    signal: expect.any(AbortSignal),
  });
  expect(job.ports.recordStockFeedSettlement).toHaveBeenCalledExactlyOnceWith(
    selected,
    [
      {
        mappingId: mapping.mappingId,
        sellerSku: mapping.sellerSku,
        productId: mapping.id,
        stock: 0,
        outcome: 'applied',
      },
    ],
    job.caller.signal
  );
});

it.each([
  { leaseId: id('a') },
  { batchId: id('a') },
  { attemptId: id('a') },
  { feedId: id('a') },
  { expiresAt: work.expiresAt + 1 },
  { tokenExpiresAt: NOW },
  { accessToken: 'synthetic-current-token\n' },
  ...Object.entries({
    merchantId: id('a'),
    integrationId: id('a'),
    shopId: id('a'),
    environment: 'production',
    marketplaceKey: 'jumia-other',
    connectionType: 'self_authorization',
    grantRevision: '8',
  }).map(([key, value]) => ({ scope: { ...work.scope, [key]: value } })),
])('rejects an altered credential binding or expired token before quota (%#)', async (credential) => {
  const job = setup({ credential });
  expect(await job.run()).toBe('held');
  expect(reserve).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  expect(job.ports.recordStockFeedSettlement).not.toHaveBeenCalled();
});

it.each([
  { feedId: feedId.toUpperCase() },
  { feedId: `${feedId}?other=feed` },
  { expiresAt: NOW },
])('rejects a malformed or expired selected renewal before credential loading (%#)', async (overrides) => {
  const job = setup({ work: { ...work, ...overrides } });
  expect(await job.run()).toBe('held');
  expect(job.events).toEqual([]);
});

it('keeps cancellation after credential load and quota denial off the wire', async () => {
  const cancelled = setup();
  cancelled.loadCredential.mockImplementationOnce(async (selected) => {
    cancelled.caller.abort();
    return {
      ...selected,
      accessToken: 'synthetic-current-token',
      tokenExpiresAt: NOW + 1_000,
    };
  });
  expect(await cancelled.run()).toBe('held');
  expect(reserve).not.toHaveBeenCalled();

  const denied = setup();
  denied.consume.mockReturnValue(false);
  expect(await denied.run()).toBe('held');
  expect(denied.consume).toHaveBeenCalledTimes(1);
  expect(send).not.toHaveBeenCalled();
  expect(denied.ports.recordStockFeedSettlement).not.toHaveBeenCalled();
});

it('rejects credential evidence from a renewal that is not accepted', async () => {
  const job = setup();
  job.loadCredential.mockImplementationOnce(async (selected) => {
    const credential = {
      ...selected,
      accessToken: 'synthetic-current-token',
      tokenExpiresAt: NOW + 1_000,
    };
    Reflect.set(credential, 'state', 'cancelled');
    return credential;
  });
  expect(await job.run()).toBe('held');
  expect(job.loadCredential).toHaveBeenCalledTimes(1);
  expect(reserve).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

it('fences expiry during quota authorization even under wall rollback', async () => {
  const job = setup();
  const samples: unknown[] = [];
  reserve.mockImplementationOnce(async (options) => {
    samples.push(options?.deadline, options?.isCurrent?.());
    job.wall.mockReturnValue(NOW - 120_000);
    job.mono.mockReturnValue(1_000);
    samples.push(options?.isCurrent?.());
    return { consume: job.consume };
  });
  expect(await job.run()).toBe('held');
  expect(samples).toEqual([1_000, true, false]);
  expect(reserve).toHaveBeenCalledTimes(1);
  expect(job.consume).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

it('does not dispatch when consumption itself cancels the renewal', async () => {
  const job = setup();
  job.consume.mockImplementationOnce(() => {
    job.caller.abort();
    return true;
  });
  expect(await job.run()).toBe('held');
  expect(job.consume).toHaveBeenCalledTimes(1);
  expect(send).not.toHaveBeenCalled();
  expect(job.ports.recordStockFeedSettlement).not.toHaveBeenCalled();
});

it('requires the scheduler gate and ignores replacement work and duplicate callbacks', async () => {
  const job = setup();
  const originalReserve = job.ports.reserveStockFeedRead;
  const originalRead = job.ports.readStockFeedOnce;
  job.ports.reserveStockFeedRead = async (selected, signal) => {
    const permit = await originalReserve(selected, signal);
    await originalRead(selected, signal);
    expect(send).not.toHaveBeenCalled();
    expect(job.consume).not.toHaveBeenCalled();
    return {
      consume: () => {
        expect(permit?.consume()).toBe(true);
        expect(permit?.consume()).toBe(false);
        expect(job.consume).not.toHaveBeenCalled();
        return true;
      },
    };
  };
  job.ports.readStockFeedOnce = async (selected, signal) => {
    await originalRead({ ...selected, feedId: id('a') }, signal);
    expect(send).not.toHaveBeenCalled();
    const result = originalRead(selected, signal);
    await originalRead(selected, signal);
    return result;
  };
  expect(await job.run()).toBe('settled');
  expect(await job.run()).toBe('held');
  expect(reserve).toHaveBeenCalledTimes(1);
  expect(job.consume).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledTimes(1);
  expect(job.ports.recordStockFeedSettlement).toHaveBeenCalledTimes(1);
});

it.each([
  ['wrong receipt', (url: string) => json({ ...feed, feedSid: id('a') }, url)],
  ['unknown', (url: string) => json({ ...feed, status: 'PENDING' }, url)],
  [
    'wrong response URL',
    () => json(feed, `https://vendor-api.jumia.com/feeds/${feedId}`),
  ],
  ['redirect', () => new Response(null, { status: 307 })],
  ['unauthorized', () => new Response(null, { status: 401 })],
  [
    'partial',
    () =>
      new Response(JSON.stringify(feed), {
        headers: {
          'content-type': 'application/json',
          'content-range': 'bytes 0-20/21',
        },
      }),
  ],
  [
    'non-JSON',
    () =>
      new Response(JSON.stringify(feed), {
        headers: { 'content-type': 'text/plain' },
      }),
  ],
  [
    'malformed',
    () =>
      new Response('{', { headers: { 'content-type': 'application/json' } }),
  ],
  ['oversized', () => Response.json({ ...feed, large: 'x'.repeat(1_048_576) })],
] as const)('does not settle or retry a %s response', async (_reason, response) => {
  const job = setup();
  send.mockImplementation(async (url) => {
    const reply = response(url);
    if (!reply.url) Object.defineProperty(reply, 'url', { value: url });
    return reply;
  });
  expect(await job.run()).toBe('held');
  expect(send).toHaveBeenCalledTimes(1);
  expect(job.ports.recordStockFeedSettlement).not.toHaveBeenCalled();
});

it.each([
  ['feedSid', '"feedSid"', id('a')],
  ['feedSid', String.raw`"feed\u0053id"`, id('a')],
  ['status', '"status"', 'FAILED'],
  ['status', String.raw`"st\u0061tus"`, 'FAILED'],
  ['productSid', '"productSid"', id('a')],
  ['productSid', String.raw`"product\u0053id"`, id('a')],
] as const)('holds conflicting %s with duplicate JSON key %s', async (field, duplicateKey, conflict) => {
  const job = setup();
  const expectedKey = JSON.stringify(field);
  const raw = JSON.stringify(feed).replace(
    `${expectedKey}:`,
    `${duplicateKey}:${JSON.stringify(conflict)},${expectedKey}:`
  );
  send.mockImplementationOnce(async (url) => {
    const response = new Response(raw, {
      headers: { 'content-type': 'application/json' },
    });
    Object.defineProperty(response, 'url', { value: url });
    return response;
  });

  expect(await job.run()).toBe('held');
  expect(send).toHaveBeenCalledTimes(1);
  expect(job.ports.recordStockFeedSettlement).not.toHaveBeenCalled();
});

it.each([
  ['live after the dispatch credential expires', 1_001, false, 'settled'],
  ['expired under wall rollback', 60_000, false, 'held'],
  ['cancelled', 1, true, 'held'],
] as const)('uses the original renewal for a response: %s', async (_reason, elapsed, cancelled, expected) => {
  const job = setup();
  send.mockImplementation(async (url) => {
    job.wall.mockReturnValue(NOW - 120_000);
    job.mono.mockReturnValue(elapsed);
    if (cancelled) job.caller.abort();
    return json(feed, url);
  });
  expect(await job.run()).toBe(expected);
  expect(job.ports.recordStockFeedSettlement).toHaveBeenCalledTimes(
    expected === 'settled' ? 1 : 0
  );
});
