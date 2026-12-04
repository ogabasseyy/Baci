import { describe, expect, it, vi } from 'vitest';
import { getOrderItems, getOrders, type JumiaOrderReadClient } from './orders';
import { createJumiaWebOrderSyncTransport } from './web-order-sync-transport';

vi.mock('@/env', () => ({}));

function fixture(authorizationId: string | null = 'grant') {
  const parent = new AbortController();
  const lease = new AbortController();
  const sendVendorRead = vi.fn<typeof fetch>();
  const consume = vi.fn(() => true);
  const reserveVendorSlot = vi.fn(async () => ({ consume }));
  const create = createJumiaWebOrderSyncTransport('staging', parent.signal, {
    sendVendorRead,
    reserveVendorSlot,
  });
  const client = create(
    {
      scope: {
        merchantId: 'merchant',
        integrationId: 'integration',
        shopId: 'shop',
        countryCode: 'NG',
        marketplaceKey: 'retail',
        authorizationId,
        environment: 'staging',
      },
      version: '1',
      accessToken: 'synthetic',
      tokenExpiresAt: Date.now() + 86_400_000,
    },
    lease.signal
  );
  function assertSingleRead(url: string) {
    expect(reserveVendorSlot).toHaveBeenCalledTimes(1);
    expect(consume).toHaveBeenCalledTimes(1);
    expect(sendVendorRead).toHaveBeenCalledExactlyOnceWith(
      `https://vendor-api-staging.jumia.com${url}`,
      expect.objectContaining({
        method: 'GET',
        redirect: 'error',
        cache: 'no-store',
        headers: {
          authorization: 'Bearer synthetic',
          accept: 'application/json',
        },
      })
    );
  }
  return {
    parent,
    lease,
    client,
    reserveVendorSlot,
    sendVendorRead,
    assertSingleRead,
  };
}

it('does not let a later integration deadline extend or replace the job cancellation', async () => {
  const t = fixture();
  t.parent.abort();
  await expect(getOrders(t.client)).rejects.toThrow('not attempted');
  expect(t.reserveVendorSlot).not.toHaveBeenCalled();
  expect(t.sendVendorRead).not.toHaveBeenCalled();
});

const reads = [
  {
    url: '/orders?shopId=shop&token=next%2Fpage',
    run: (client: JumiaOrderReadClient) =>
      getOrders(client, { shopId: 'shop', nextToken: 'next/page' }),
    body: '{"orders":[],"isLastPage":true,"nextToken":null}',
    duplicate: String.raw`{"orders":[],"isLastPage":true,"nextToken":"foreign-page","next\u0054oken":null}`,
    output: { orders: [], isLastPage: true, nextToken: null },
  },
  {
    url: '/orders/items?orderId=order%2Fone',
    run: (client: JumiaOrderReadClient) => getOrderItems(client, 'order/one'),
    body: '{"orderId":"order/one","orderNumber":"1","items":[]}',
    duplicate: String.raw`{"orderId":"foreign-order","order\u0049d":"order/one","orderNumber":"1","items":[]}`,
    output: { orderId: 'order/one', orderNumber: '1', items: [] },
  },
];

function jsonResponse(body: BodyInit, headers?: Record<string, string>) {
  return new Response(body, {
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
  });
}

describe.each([
  { mode: 'Self Authorization', authorizationId: 'grant' },
  { mode: 'OAuth', authorizationId: null },
])('$mode', ({ authorizationId }) => {
  it.each(reads)('accepts a bounded JSON result for $url', async (read) => {
    const t = fixture(authorizationId);
    t.sendVendorRead.mockResolvedValueOnce(jsonResponse(read.body));
    await expect(read.run(t.client)).resolves.toEqual(read.output);
    t.assertSingleRead(read.url);
  });

  it.each(reads)('rejects escaped duplicate keys for $url', async (read) => {
    const t = fixture(authorizationId);
    t.sendVendorRead.mockResolvedValueOnce(jsonResponse(read.duplicate));
    await expect(read.run(t.client)).rejects.toThrow(
      'Invalid order read response'
    );
    t.assertSingleRead(read.url);
  });

  it.each(reads)('rejects actual oversized body for $url', async (read) => {
    const t = fixture(authorizationId);
    t.sendVendorRead.mockResolvedValueOnce(
      jsonResponse(read.body.padStart(1_048_577, ' '))
    );
    await expect(read.run(t.client)).rejects.toThrow(
      'Invalid order read response'
    );
    t.assertSingleRead(read.url);
  });

  it.each(reads)('rejects JSON-shaped text/plain for $url', async (read) => {
    const t = fixture(authorizationId);
    t.sendVendorRead.mockResolvedValueOnce(
      jsonResponse(read.body, { 'content-type': 'text/plain' })
    );
    await expect(read.run(t.client)).rejects.toThrow(
      'Invalid order read response'
    );
    t.assertSingleRead(read.url);
  });

  it.each(
    reads
  )('cancels an unfinished body on lease abort for $url', async (read) => {
    const t = fixture(authorizationId);
    const cancel = vi.fn();
    let beginRead: () => void = () => undefined;
    const reading = new Promise<void>((resolve) => {
      beginRead = resolve;
    });
    let source: ReadableStreamDefaultController<Uint8Array> | undefined;
    let queued = false;
    const body = new ReadableStream<Uint8Array>(
      {
        start(controller) {
          source = controller;
        },
        pull(controller) {
          if (queued) return;
          queued = true;
          controller.enqueue(new TextEncoder().encode(read.body));
          beginRead();
        },
        cancel,
      },
      { highWaterMark: 0 }
    );
    t.sendVendorRead.mockResolvedValueOnce(jsonResponse(body));
    const result = read.run(t.client).catch((error: unknown) => error);
    try {
      await reading;
      t.lease.abort();
      await vi.waitFor(() => expect(cancel).toHaveBeenCalledOnce(), {
        timeout: 100,
        interval: 5,
      });
      await expect(result).resolves.toMatchObject({
        status: 502,
        message: expect.stringContaining('Invalid order read response'),
      });
      t.assertSingleRead(read.url);
    } finally {
      if (!cancel.mock.calls.length) source?.close();
      await result;
    }
  });

  it.each(
    reads
  )('rejects $url after the monotonic attempt deadline', async (read) => {
    const t = fixture(authorizationId);
    let clock = 10;
    const now = vi.spyOn(performance, 'now').mockImplementation(() => clock);
    t.sendVendorRead.mockImplementationOnce(async () => {
      clock += 30_001;
      return jsonResponse(read.body);
    });
    try {
      await expect(read.run(t.client)).rejects.toThrow(
        'Invalid order read response'
      );
      t.assertSingleRead(read.url);
    } finally {
      now.mockRestore();
    }
  });
});
