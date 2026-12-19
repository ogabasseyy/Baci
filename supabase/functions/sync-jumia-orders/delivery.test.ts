import { afterEach, expect, it, vi } from 'vitest';
import { settleNotifications } from './delivery';
import type { MarketplaceIntegration } from './types';

const scope = {
  id: 'integration',
  merchant_id: 'merchant',
  shop_id: 'shop',
} as MarketplaceIntegration;
function fixture() {
  const entry: Record<string, unknown> = {
    jumia_order_id: 'order',
    shop_id: 'shop',
    merchant_id: 'merchant',
    integration_id: 'integration',
    state: 'ready',
    attempt_id: null,
    tickets: null,
  };
  const cache = {
    jumia_order_id: 'order',
    jumia_shop_id: 'shop',
    merchant_id: 'merchant',
    jumia_order_number: '42',
    total_amount: 100,
    currency: 'NGN',
    customer_name: 'Buyer',
    notification_sent: false,
  };
  let markerFails = false;
  const db = {
    from(table: string) {
      let patch: Record<string, unknown> | undefined;
      const row: Record<string, unknown> =
        table === 'jumia_orders' ? cache : entry;
      const filters: Array<() => boolean> = [];
      const query = {
        select: () => query,
        eq(k: string, v: unknown) {
          filters.push(() => row[k] === v);
          return query;
        },
        neq(k: string, v: unknown) {
          filters.push(() => row[k] !== v);
          return query;
        },
        in(k: string, v: unknown[]) {
          filters.push(() => v.includes(row[k]));
          return query;
        },
        update(p: Record<string, unknown>) {
          patch = p;
          return query;
        },
        async limit() {
          if (table === 'push_tokens')
            return { data: [{ token: 'synthetic-token' }] };
          return {
            data: filters.every((fn) => fn()) ? [structuredClone(row)] : [],
          };
        },
        async maybeSingle() {
          if (!filters.every((fn) => fn())) return { data: null };
          if (table === 'jumia_orders' && patch && markerFails)
            return { error: 'failed' };
          if (patch) Object.assign(row, patch);
          return { data: structuredClone(row) };
        },
      };
      return query;
    },
  };
  const transport = vi.fn();
  vi.stubGlobal('fetch', transport);
  return {
    entry,
    cache,
    transport,
    failMarker: (fail: boolean) => {
      markerFails = fail;
    },
    run: () => settleNotifications(db as never, scope),
  };
}
afterEach(() => vi.unstubAllGlobals());
const ticket = () => Response.json({ data: [{ id: 'ticket', status: 'ok' }] });
const receipt = () => Response.json({ data: { ticket: { status: 'ok' } } });
it('holds an unknown send without ever resending', async () => {
  const f = fixture();
  f.transport.mockRejectedValueOnce(new Error('lost acknowledgement'));
  await expect(f.run()).rejects.toThrow();
  expect(f.entry.state).toBe('sending');
  await expect(f.run()).rejects.toThrow();
  expect(f.transport).toHaveBeenCalledTimes(1);
  expect(f.cache.notification_sent).toBe(false);
});
it('reconciles a missing receipt, then a failed marker, without another push', async () => {
  const f = fixture();
  f.transport
    .mockResolvedValueOnce(ticket())
    .mockResolvedValueOnce(Response.json({ data: {} }))
    .mockResolvedValueOnce(receipt())
    .mockResolvedValueOnce(receipt());
  await expect(f.run()).rejects.toThrow();
  expect(f.entry.state).toBe('accepted');
  expect(f.entry.tickets).toEqual(['ticket']);
  f.failMarker(true);
  await expect(f.run()).rejects.toThrow();
  expect(f.cache.notification_sent).toBe(false);
  f.failMarker(false);
  await f.run();
  expect(f.cache.notification_sent).toBe(true);
  expect(f.entry.state).toBe('done');
  await f.run();
  expect(
    f.transport.mock.calls.map(([path]) => path.split('/').at(-1))
  ).toEqual(['send', 'getReceipts', 'getReceipts', 'getReceipts']);
});
it('retries only a complete explicit rejection on the next invocation', async () => {
  const f = fixture();
  f.transport
    .mockResolvedValueOnce(
      Response.json({
        data: [{ status: 'error', details: { error: 'MessageRateExceeded' } }],
      })
    )
    .mockResolvedValueOnce(ticket())
    .mockResolvedValueOnce(receipt());
  await expect(f.run()).rejects.toThrow();
  expect(f.entry.state).toBe('ready');
  expect(f.cache.notification_sent).toBe(false);
  await f.run();
  expect(f.cache.notification_sent).toBe(true);
});
it('one concurrent claimant wins; a losing invocation cannot send', async () => {
  const f = fixture();
  f.transport.mockResolvedValueOnce(ticket()).mockResolvedValueOnce(receipt());
  const result = await Promise.allSettled([f.run(), f.run()]);
  expect(result.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(f.transport).toHaveBeenCalledTimes(2);
});
