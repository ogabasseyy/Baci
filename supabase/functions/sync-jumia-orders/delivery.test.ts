import { afterEach, expect, it, vi } from 'vitest';
import { enqueueNotifications, settleNotifications } from './delivery';
import type { MarketplaceIntegration } from './types';

const scope = {
  id: 'integration',
  merchant_id: 'merchant',
  shop_id: 'shop',
} as MarketplaceIntegration;
function fixture(tokens = [{ token: 'synthetic-token' }]) {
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
  const detached = {
    ...entry,
    jumia_order_id: 'old',
    integration_id: 'predecessor',
    state: 'sending',
  };
  let includeDetached = false;
  let markerFails = false;
  const db = {
    from(table: string) {
      let patch: Record<string, unknown> | undefined;
      const row: Record<string, unknown> =
        table === 'jumia_orders' ? cache : entry;
      const filters: Array<(candidate: Record<string, unknown>) => boolean> =
        [];
      const query = {
        select: () => query,
        async upsert() {
          return { error: null };
        },
        eq(k: string, v: unknown) {
          filters.push((candidate) => candidate[k] === v);
          return query;
        },
        neq(k: string, v: unknown) {
          filters.push((candidate) => candidate[k] !== v);
          return query;
        },
        in(k: string, v: unknown[]) {
          filters.push((candidate) => v.includes(candidate[k]));
          return query;
        },
        update(p: Record<string, unknown>) {
          patch = p;
          return query;
        },
        async limit() {
          if (table === 'push_tokens') return { data: tokens };
          return {
            data: (table === 'jumia_edge_expo_delivery' && includeDetached
              ? [detached, row]
              : [row]
            )
              .filter((candidate) => filters.every((fn) => fn(candidate)))
              .map((candidate) => structuredClone(candidate)),
          };
        },
        async maybeSingle() {
          if (!filters.every((fn) => fn(row))) return { data: null };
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
    includeDetached: () => {
      includeDetached = true;
    },
    failMarker: (fail: boolean) => {
      markerFails = fail;
    },
    run: () => settleNotifications(db as never, scope),
    enqueue: () => enqueueNotifications(db as never, scope, new Set(['order'])),
  };
}
afterEach(() => vi.unstubAllGlobals());
it.each([
  'ready',
  'sending',
  'accepted',
])('holds detached %s obligations without sending', async (state) => {
  const f = fixture();
  f.entry.integration_id = 'predecessor';
  f.entry.state = state;
  await expect(f.enqueue()).rejects.toThrow();
  await expect(f.run()).rejects.toThrow();
  expect(f.transport).not.toHaveBeenCalled();
  expect(f.entry.state).toBe(state);
});
const ticket = () => Response.json({ data: [{ id: 'ticket', status: 'ok' }] });
const receipt = () => Response.json({ data: { ticket: { status: 'ok' } } });
it('drains current obligations while holding detached ones', async () => {
  const f = fixture();
  f.includeDetached();
  f.transport.mockResolvedValueOnce(ticket()).mockResolvedValueOnce(receipt());
  await expect(f.run()).rejects.toThrow('reconciliation');
  expect(f.entry.state).toBe('done');
  expect(f.cache.notification_sent).toBe(true);
});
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
it('identifies the Edge sender and holds a lost acknowledgement across worker changes', async () => {
  const f = fixture();
  f.transport.mockRejectedValueOnce(new Error('network'));
  await expect(f.run()).rejects.toThrow();
  expect(f.entry.sender).toBe('edge');
  f.entry.sender = 'vps';
  await expect(f.run()).rejects.toThrow();
  expect(f.transport).toHaveBeenCalledOnce();
});
it('does not mark a zero-recipient obligation as delivered', async () => {
  const f = fixture([]);
  await f.run();
  expect(f.entry.state).toBe('done');
  expect(f.cache.notification_sent).toBe(false);
  expect(f.transport).not.toHaveBeenCalled();
});
