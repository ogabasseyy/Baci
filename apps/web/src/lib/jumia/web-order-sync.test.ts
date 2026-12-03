import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createJumiaOrderSyncPost } from '@/app/api/cron/jumia-order-sync/job-handler';
import { item, order } from './order-sync.test-helpers';
import {
  canonicalId,
  checkpoint,
  empty,
  itemsPage,
  leaseId,
  listing,
  row,
  selection,
  setup,
} from './web-order-sync.test-helpers';

vi.mock('@/env', () => ({}));
describe('dormant Web order leases', () => {
  beforeEach(() =>
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw Error('unexpected network');
      })
    )
  );
  afterEach(() => {
    const calls = vi.mocked(fetch).mock.calls.length;
    vi.unstubAllGlobals();
    expect(calls).toBe(0);
  });
  it('meters all pages and items, then persists, settles and finishes the exact leased checkpoint', async () => {
    const job = setup();
    job.reply(
      { ...listing, isLastPage: false, nextToken: ' n+=& é ' },
      empty,
      itemsPage
    );
    const handler = createJumiaOrderSyncPost({
      enabled: () => true,
      getCronSecret: () => 'synthetic',
      getEnvironment: () => 'staging',
      run: job.run,
    });
    const response = await handler(
      new Request('https://example.test/api/cron/jumia-order-sync', {
        method: 'POST',
        headers: { authorization: 'Bearer synthetic' },
      })
    );
    expect(response.status).toBe(200);
    const p = job.ports;
    expect(p.selectActiveIntegrations).toHaveBeenCalledExactlyOnceWith(
      { platform: 'jumia', isActive: true, environment: 'staging' },
      job.scope.signal
    );
    expect(p.reserveVendorSlot).toHaveBeenCalledTimes(3);
    const urls = p.sendVendorRead.mock.calls.map(([url]) => new URL(url));
    expect(urls.map((u) => u.pathname)).toEqual([
      '/orders',
      '/orders',
      '/orders/items',
    ]);
    expect(urls[0]?.origin).toBe('https://vendor-api-staging.jumia.com');
    expect(Object.fromEntries(urls[0]?.searchParams ?? [])).toEqual({
      country: 'NG',
      shopId: 'shop-1',
      size: '100',
      updatedAfter: '2026-04-25T06:50:00Z',
      updatedBefore: checkpoint,
    });
    expect(Object.fromEntries(urls[1]?.searchParams ?? [])).toEqual({
      ...Object.fromEntries(urls[0]?.searchParams ?? []),
      token: ' n+=& é ',
    });
    expect(urls[2]?.searchParams.get('orderId')).toBe(order.id);
    for (const [, init] of p.sendVendorRead.mock.calls) {
      expect(init).toMatchObject({
        method: 'GET',
        redirect: 'error',
        cache: 'no-store',
      });
      expect(new Headers(init.headers).get('authorization')).toBe(
        'Bearer synthetic-access'
      );
    }
    expect(p.persistCanonicalOrderAndItems).toHaveBeenCalledExactlyOnceWith(
      leaseId,
      order,
      [item],
      expect.any(AbortSignal)
    );
    expect(p.write_jumia_order_scheduler_cache).toHaveBeenCalledExactlyOnceWith(
      {
        p_lease_id: leaseId,
        p_cache: expect.objectContaining({
          merchant_id: row.merchant_id,
          jumia_shop_id: 'shop-1',
          marketplace_key: 'NG-RETAIL',
          jumia_order_id: order.id,
          baci_order_id: canonicalId,
          notification_sent: false,
        }),
      },
      expect.any(AbortSignal)
    );
    expect(p.claimOrderNotification).toHaveBeenCalledExactlyOnceWith(
      leaseId,
      order.id,
      canonicalId,
      expect.any(AbortSignal)
    );
    expect(job.sendClaimedNotification).toHaveBeenCalledTimes(1);
    expect(
      p.finish_jumia_order_scheduler_cursor
    ).toHaveBeenCalledExactlyOnceWith(
      { p_lease_id: leaseId, p_last_sync_at: checkpoint },
      expect.any(AbortSignal)
    );
    expect(p.sendTokenRefresh).not.toHaveBeenCalled();
  });
  it.each([
    { resource: 'listing', status: 206 },
    { resource: 'items', status: 206 },
    { resource: 'listing', status: 200, contentRange: 'bytes 0-63/128' },
    { resource: 'items', status: 200, contentRange: 'bytes 0-63/128' },
  ])('holds a partial $resource response (HTTP $status) before import', async ({
    resource,
    status,
    contentRange,
  }) => {
    const job = setup();
    const { sendVendorRead } = job.ports;
    const partial = Response.json(
      resource === 'listing' ? listing : itemsPage,
      {
        status,
        headers: contentRange ? { 'Content-Range': contentRange } : undefined,
      }
    );
    if (resource === 'listing') {
      sendVendorRead.mockResolvedValueOnce(partial);
      job.reply(itemsPage);
    } else {
      job.reply(listing);
      sendVendorRead.mockResolvedValueOnce(partial);
    }

    const result = await job.run();

    expect(
      sendVendorRead.mock.calls.map(([url]) => new URL(url).pathname)
    ).toEqual(
      resource === 'listing' ? ['/orders'] : ['/orders', '/orders/items']
    );
    expect(job.ports.persistCanonicalOrderAndItems).not.toHaveBeenCalled();
    expect(
      job.ports.finish_jumia_order_scheduler_cursor
    ).not.toHaveBeenCalled();
    expect(result).toEqual({ failed: true, stockHeld: 0 });
  });
  it.each([
    { page: { ...listing, nextToken: undefined }, readCount: 1 },
    { page: { ...listing, nextToken: 'still-more' }, readCount: 1 },
    { page: { ...listing, isLastPage: false, nextToken: null }, readCount: 1 },
    { page: { ...listing, isLastPage: false, nextToken: '  ' }, readCount: 1 },
    {
      page: { ...listing, isLastPage: false, nextToken: 'x'.repeat(2049) },
      readCount: 1,
    },
    {
      page: { ...listing, isLastPage: false, nextToken: 'é'.repeat(1025) },
      readCount: 1,
    },
    {
      page: { ...listing, isLastPage: false, nextToken: '\uD800' },
      readCount: 1,
    },
    {
      page: { ...listing, isLastPage: false, nextToken: 'cycle' },
      readCount: 2,
    },
  ])('holds contradictory, invalid, or repeated page evidence before import', async ({
    page,
    readCount,
  }) => {
    const job = setup();
    job.reply(page, page, empty, itemsPage);
    expect(await job.run()).toEqual({ failed: true, stockHeld: 0 });
    expect(job.ports.sendVendorRead).toHaveBeenCalledTimes(readCount);
    expect(job.ports.persistCanonicalOrderAndItems).not.toHaveBeenCalled();
    expect(
      job.ports.finish_jumia_order_scheduler_cursor
    ).not.toHaveBeenCalled();
  });
  it('does not confuse an empty successful listing with a failed listing', async () => {
    const job = setup();
    job.reply(empty);
    expect(await job.run()).toEqual({ failed: false, stockHeld: 0 });
    expect(job.ports.persistCanonicalOrderAndItems).not.toHaveBeenCalled();
    expect(job.ports.finish_jumia_order_scheduler_cursor).toHaveBeenCalledTimes(
      1
    );
  });
  it.each([
    'cache conflict',
    'cache acknowledgement',
    'canonical acknowledgement',
    'foreign canonical',
    'malformed canonical',
    'notification claim',
    'notification acknowledgement',
    'cancel after cache',
  ])('holds the entire cursor on %s', async (kind) => {
    const job = setup();
    job.reply(listing, itemsPage);
    const p = job.ports;
    if (kind === 'cache conflict')
      p.write_jumia_order_scheduler_cache.mockResolvedValueOnce(false);
    if (kind === 'cache acknowledgement')
      p.write_jumia_order_scheduler_cache.mockRejectedValueOnce(
        Error('private details')
      );
    if (kind === 'canonical acknowledgement')
      p.persistCanonicalOrderAndItems.mockRejectedValueOnce(
        Error('private details')
      );
    if (kind === 'foreign canonical')
      p.persistCanonicalOrderAndItems.mockResolvedValueOnce({
        canonicalId,
        jumiaOrderId: 'other-order',
      });
    if (kind === 'malformed canonical')
      p.persistCanonicalOrderAndItems.mockResolvedValueOnce({
        canonicalId: 'invalid',
        jumiaOrderId: order.id,
      });
    if (kind === 'notification claim')
      p.claimOrderNotification.mockResolvedValueOnce(null);
    if (kind === 'notification acknowledgement')
      job.sendClaimedNotification.mockRejectedValueOnce(Error('lost ack'));
    if (kind === 'cancel after cache')
      p.write_jumia_order_scheduler_cache.mockImplementationOnce(async () => {
        job.controller.abort();
        return true;
      });
    expect(await job.run()).toEqual({ failed: true, stockHeld: 0 });
    expect(p.finish_jumia_order_scheduler_cursor).not.toHaveBeenCalled();
    if (!kind.startsWith('notification'))
      expect(p.claimOrderNotification).not.toHaveBeenCalled();
    expect(job.sendClaimedNotification).toHaveBeenCalledTimes(
      kind === 'notification acknowledgement' ? 1 : 0
    );
  });
  it('does not deliver again for a settled notification', async () => {
    const job = setup();
    job.reply(listing, itemsPage);
    job.ports.claimOrderNotification.mockResolvedValueOnce({
      status: 'delivered',
    });
    expect(await job.run()).toEqual({ failed: false, stockHeld: 0 });
    expect(job.sendClaimedNotification).not.toHaveBeenCalled();
  });
  it.each([
    'wrong number',
    'empty items',
    'foreign shop',
    'wrong order ID',
    'foreign country',
    'partial items',
  ])('rejects %s item response before persistence', async (kind) => {
    const job = setup();
    job.reply(
      kind === 'partial items'
        ? { ...listing, orders: [{ ...order, totalItems: 2 }] }
        : listing,
      {
        ...itemsPage,
        orderId: kind === 'wrong order ID' ? 'other' : order.id,
        orderNumber: kind === 'wrong number' ? 'other' : order.number,
        items:
          kind === 'empty items'
            ? []
            : [
                {
                  ...item,
                  shopId: kind === 'foreign shop' ? 'other' : item.shopId,
                  country: {
                    ...item.country,
                    code: kind === 'foreign country' ? 'EG' : 'NG',
                  },
                },
              ],
      }
    );
    expect(await job.run()).toEqual({ failed: true, stockHeld: 0 });
    expect(job.ports.persistCanonicalOrderAndItems).not.toHaveBeenCalled();
    expect(
      job.ports.finish_jumia_order_scheduler_cursor
    ).not.toHaveBeenCalled();
  });
  it.each([
    'denied later page',
    'denied item',
    'foreign later page',
    'repeated order',
    'wire failure',
    'cancel in reservation',
  ])('abandons %s without starting storage or advancing', async (kind) => {
    const job = setup();
    const p = job.ports;
    if (kind === 'wire failure')
      p.sendVendorRead.mockRejectedValueOnce(Error('sensitive redirect body'));
    else if (kind === 'cancel in reservation')
      p.reserveVendorSlot.mockImplementationOnce(async () => {
        job.controller.abort();
        return {
          consume: () => {
            throw Error('late permit');
          },
        };
      });
    else if (kind === 'denied item') {
      job.reply(listing);
      p.reserveVendorSlot
        .mockResolvedValueOnce({ consume: () => true })
        .mockResolvedValueOnce({ consume: () => false });
    } else {
      job.reply(
        { ...listing, isLastPage: false, nextToken: 'next' },
        kind === 'foreign later page'
          ? { ...listing, orders: [{ ...order, shopIds: ['elsewhere'] }] }
          : listing
      );
      if (kind === 'denied later page')
        p.reserveVendorSlot
          .mockResolvedValueOnce({ consume: () => true })
          .mockResolvedValueOnce(null);
    }
    expect(await job.run()).toEqual({ failed: true, stockHeld: 0 });
    expect(p.persistCanonicalOrderAndItems).not.toHaveBeenCalled();
    expect(p.finish_jumia_order_scheduler_cursor).not.toHaveBeenCalled();
  });
  it.each([
    'stale',
    'lost acknowledgement',
  ])('never replays a %s finish', async (kind) => {
    const job = setup();
    job.reply(empty);
    const finish = job.ports.finish_jumia_order_scheduler_cursor;
    if (kind === 'stale') finish.mockResolvedValueOnce(false);
    else finish.mockRejectedValueOnce(Error('lost ack'));
    expect(await job.run()).toEqual({ failed: true, stockHeld: 0 });
    expect(finish).toHaveBeenCalledTimes(1);
  });
  it('does not process stock-only rows', async () => {
    const job = setup();
    job.ports.selectActiveIntegrations.mockResolvedValueOnce([
      {
        ...selection(),
        row: { ...row, sync_config: { orders: false, stock: true } },
      },
    ]);
    expect(await job.run()).toEqual({ failed: false, stockHeld: 1 });
    expect(job.ports.loadCredential).not.toHaveBeenCalled();
  });
  it('stops cancelled discovery before opening credentials', async () => {
    const job = setup();
    job.ports.selectActiveIntegrations.mockImplementationOnce(async () => {
      job.controller.abort();
      throw Error('cancelled');
    });
    expect(await job.run()).toEqual({ failed: true, stockHeld: 0 });
    expect(job.ports.loadCredential).not.toHaveBeenCalled();
  });
});
