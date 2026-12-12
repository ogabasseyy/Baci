import { expect } from 'vitest';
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
  setup,
} from './web-order-sync.test-helpers';

export async function verifyLeasedCheckpointFlow() {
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
  expect(p.finish_jumia_order_scheduler_cursor).toHaveBeenCalledExactlyOnceWith(
    { p_lease_id: leaseId, p_last_sync_at: checkpoint },
    expect.any(AbortSignal)
  );
  expect(p.sendTokenRefresh).not.toHaveBeenCalled();
}
