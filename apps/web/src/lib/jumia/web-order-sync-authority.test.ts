import { expect, it, vi } from 'vitest';
import { order } from './order-sync.test-helpers';
import { runJumiaWebOrderSync } from './web-order-sync';
import {
  empty,
  itemsPage,
  listing,
  readyWindow,
  row,
  selection,
  setup,
} from './web-order-sync.test-helpers';

it('holds a never-synced cursor instead of moving its rolling lookback on every retry', async () => {
  const j = setup();
  j.ports.selectActiveIntegrations.mockResolvedValueOnce([
    { ...selection(), row: { ...row, last_sync_at: null } },
  ] as unknown as ReturnType<typeof selection>[]);
  j.reply(empty);
  expect(await j.run()).toEqual({ failed: true, stockHeld: 0 });
  expect(j.ports.loadCredential).not.toHaveBeenCalled();
  expect(j.ports.finish_jumia_order_scheduler_cursor).not.toHaveBeenCalled();
});
it.each([
  'contradictory shop',
  'invalid order ID',
  'oversized order ID',
])('holds %s listing before any item read or persistence', async (kind) => {
  const j = setup();
  const changed = {
    ...order,
    id:
      kind === 'invalid order ID'
        ? 'a\0b'
        : kind === 'oversized order ID'
          ? 'é'.repeat(129)
          : order.id,
    shopIds:
      kind === 'contradictory shop'
        ? [row.shop_id, 'elsewhere']
        : order.shopIds,
  };
  j.reply(
    { ...listing, orders: [changed] },
    { ...itemsPage, orderId: changed.id }
  );
  expect(await j.run()).toEqual({ failed: true, stockHeld: 0 });
  expect(j.ports.sendVendorRead).toHaveBeenCalledTimes(1);
  expect(j.ports.persistCanonicalOrderAndItems).not.toHaveBeenCalled();
});

it.each([
  '2026-04-25T06:49:59Z',
  '2026-04-25T09:00:01Z',
  '2026-04-25T09:00:00.000001Z',
  '2026-04-25T10:00:00.000001+01:00',
])('denies order outside leased listing window: %s', async (updatedAt) => {
  const j = setup();
  j.reply({ ...listing, orders: [{ ...order, updatedAt }] }, itemsPage);
  expect(await j.run()).toEqual({ failed: true, stockHeld: 0 });
  expect(j.ports.persistCanonicalOrderAndItems).not.toHaveBeenCalled();
});
it.each([
  '2026-04-25T10:00:00.000000+01:00',
  '2026-04-25T08:00:00-01:00',
  '2026-04-25T08:59:59.999999Z',
  '2026-04-25T07:50:00.000000+01:00',
])('accepts an instant exactly on or within the bounded UTC window: %s', async (updatedAt) => {
  const j = setup();
  j.reply({ ...listing, orders: [{ ...order, updatedAt }] }, itemsPage);
  expect(await j.run()).toEqual({ failed: false, stockHeld: 0 });
  expect(j.ports.finish_jumia_order_scheduler_cursor).toHaveBeenCalledTimes(1);
});
it('holds unbounded timestamp evidence before submitting the manifest or reading items', async () => {
  const j = setup();
  j.reply(
    {
      ...listing,
      orders: [
        { ...order, updatedAt: `2026-04-25T08:02:00.${'0'.repeat(256)}Z` },
      ],
    },
    itemsPage
  );
  expect(await j.run()).toEqual({ failed: true, stockHeld: 0 });
  expect(j.ports.sendVendorRead).toHaveBeenCalledTimes(1);
  expect(j.ports.attestOrderWindow).not.toHaveBeenCalled();
});
it.each([
  ['missing fingerprint', undefined],
  ['malformed fingerprint', 'v1:sha256:abc'],
  ['unsupported fingerprint version', `v2:sha256:${'0'.repeat(64)}`],
  ['different fingerprint', `v1:sha256:${'0'.repeat(64)}`],
] as const)('holds an otherwise ready listing with a %s before any item effects', async (_name, value) => {
  const j = setup();
  j.reply(listing, itemsPage);
  j.ports.attestOrderWindow.mockImplementationOnce(async (window) => {
    const receipt = readyWindow(window);
    const member = { ...receipt.members[0] };
    if (value === undefined)
      Reflect.deleteProperty(member, 'listingFingerprint');
    else Object.assign(member, { listingFingerprint: value });
    return { ...receipt, members: [member] };
  });

  expect(await j.run()).toEqual({ failed: true, stockHeld: 0 });
  expect(j.ports.sendVendorRead).toHaveBeenCalledOnce();
  expect(j.ports.persistCanonicalOrderAndItems).not.toHaveBeenCalled();
  expect(j.ports.write_jumia_order_scheduler_cache).not.toHaveBeenCalled();
  expect(j.ports.claimOrderNotification).not.toHaveBeenCalled();
  expect(j.ports.finish_jumia_order_scheduler_cursor).not.toHaveBeenCalled();
});
it.each([
  1000, 1001,
])('enforces the SQL member limit while listing %i orders', async (count) => {
  const j = setup();
  const orders = Array.from({ length: 1000 }, (_, i) => ({
    ...order,
    id: i === 0 ? order.id : `order-${i}`,
  }));
  // Exercise a 1,000-member window, not an oversized single provider response.
  for (let offset = 0; offset < 1000; offset += 100) {
    const isLastPage = count === 1000 && offset === 900;
    j.reply({
      orders: orders.slice(offset, offset + 100),
      isLastPage,
      nextToken: isLastPage ? null : `page-${offset + 100}`,
    });
  }
  if (count === 1001) {
    j.reply(
      {
        orders: [{ ...order, id: 'overflow' }],
        isLastPage: false,
        nextToken: 'unused',
      },
      empty
    );
  } else {
    j.reply(itemsPage);
    // Stop after proving exactly 1,000 can start the per-order work.
    j.ports.persistCanonicalOrderAndItems.mockRejectedValueOnce(
      Error('synthetic stop')
    );
  }
  expect(await j.run()).toEqual({ failed: true, stockHeld: 0 });
  const paths = j.ports.sendVendorRead.mock.calls.map(
    ([u]) => new URL(u).pathname
  );
  expect(paths).toEqual([
    ...Array.from({ length: 10 }, () => '/orders'),
    count === 1001 ? '/orders' : '/orders/items',
  ]);
  expect(j.ports.persistCanonicalOrderAndItems).toHaveBeenCalledTimes(
    count === 1000 ? 1 : 0
  );
  expect(j.ports.write_jumia_order_scheduler_cache).not.toHaveBeenCalled();
  expect(j.ports.claimOrderNotification).not.toHaveBeenCalled();
  expect(j.ports.attestOrderWindow).toHaveBeenCalledTimes(1);
  expect(j.ports.attestOrderWindow.mock.calls[0]?.[0].members).toHaveLength(
    count
  );
  expect(j.ports.finish_jumia_order_scheduler_cursor).not.toHaveBeenCalled();
});
it('reports exact aggregate item pressure before any provider item read, even if the adapter replies ready', async () => {
  const j = setup();
  j.reply({
    ...listing,
    orders: Array.from({ length: 79 }, (_, index) => ({
      ...order,
      id: `heavy-${index}`,
      totalItems: 128,
    })),
  });

  expect(await j.run()).toEqual({ failed: true, stockHeld: 0 });
  expect(
    j.ports.attestOrderWindow.mock.calls[0]?.[0].members[78]
  ).toMatchObject({
    orderId: 'heavy-78',
    totalItems: 128,
  });
  expect(j.ports.sendVendorRead).toHaveBeenCalledOnce();
  expect(j.ports.persistCanonicalOrderAndItems).not.toHaveBeenCalled();
  expect(j.ports.finish_jumia_order_scheduler_cursor).not.toHaveBeenCalled();
});
it('holds a ready receipt whose child count does not match a listing member', async () => {
  const j = setup();
  j.reply(listing, itemsPage);
  j.ports.attestOrderWindow.mockImplementationOnce(async (window) => {
    const receipt = readyWindow(window);
    return { ...receipt, members: [{ ...receipt.members[0], totalItems: 2 }] };
  });
  expect(await j.run()).toEqual({ failed: true, stockHeld: 0 });
  expect(j.ports.sendVendorRead).toHaveBeenCalledOnce();
  expect(j.ports.persistCanonicalOrderAndItems).not.toHaveBeenCalled();
});
it.each([
  ['valid overflow', 'next-1000', true, 1],
  ['malformed token', ' ', true, 0],
  ['cyclic token', 'next-1', true, 0],
  ['valid token without overflow', 'next-1000', false, 0],
] as const)('holds at the final permitted page with %s without requesting another page', async (_label, tail, extra, attestations) => {
  const job = setup();
  job.reply(
    ...Array.from({ length: 1_000 }, (_, index) => ({
      orders: [
        { ...order, id: `page-order-${index + 1}` },
        ...(index === 999 && extra
          ? [{ ...order, id: 'page-order-1001' }]
          : []),
      ],
      isLastPage: false,
      nextToken: index === 999 ? tail : `next-${index + 1}`,
    }))
  );
  expect(await job.run()).toEqual({ failed: true, stockHeld: 0 });
  expect(job.ports.sendVendorRead).toHaveBeenCalledTimes(1_000);
  expect(job.ports.attestOrderWindow).toHaveBeenCalledTimes(attestations);
  if (attestations) {
    const members = job.ports.attestOrderWindow.mock.calls[0]?.[0].members;
    expect(members).toHaveLength(1_001);
    expect(members?.at(-1)?.orderId).toBe('page-order-1001');
  }
  expect(job.ports.persistCanonicalOrderAndItems).not.toHaveBeenCalled();
  expect(job.ports.finish_jumia_order_scheduler_cursor).not.toHaveBeenCalled();
});
it.each([
  'rejected',
  'scope mismatch',
  'revision mismatch',
  'malformed expiry',
  'expired',
])('does not dispatch or stamp on %s credential', async (kind) => {
  const job = setup();
  const p = job.ports;
  if (kind === 'rejected')
    p.loadCredential.mockRejectedValueOnce(
      Error('private credential material')
    );
  else
    p.loadCredential.mockImplementationOnce(async (scope) => ({
      scope: {
        ...scope,
        shopId: kind === 'scope mismatch' ? 'other' : scope.shopId,
      },
      version: kind === 'revision mismatch' ? '2' : '1',
      accessToken: 'synthetic',
      tokenExpiresAt:
        kind === 'expired'
          ? 0
          : kind === 'malformed expiry'
            ? Number.POSITIVE_INFINITY
            : Date.now() + 86_400_000,
    }));
  expect(await job.run()).toEqual({ failed: true, stockHeld: 0 });
  expect(p.reserveVendorSlot).not.toHaveBeenCalled();
  expect(p.sendTokenRefresh).not.toHaveBeenCalled();
  expect(p.finish_jumia_order_scheduler_cursor).not.toHaveBeenCalled();
});

vi.mock('@/env', () => ({}));
vi.mock('node:timers/promises', () => ({ setTimeout: async () => undefined }));
it('requires neither OAuth refresh material nor any token-sending capability for a leased self grant', async () => {
  const job = setup();
  const {
    prepareOAuthRefresh: _refresh,
    sendTokenRefresh: _send,
    ...closed
  } = job.ports;
  job.reply(empty);
  expect(await runJumiaWebOrderSync(job.scope, closed)).toEqual({
    failed: false,
    stockHeld: 0,
  });
});
it.each([
  'attestOrderWindow',
  'write_jumia_order_scheduler_cache',
  'finish_jumia_order_scheduler_cursor',
  'claimOrderNotification',
  'persistCanonicalOrderAndItems',
] as const)('refuses a missing %s operation before touching generic fallbacks or the provider', async (name) => {
  const job = setup();
  const from = vi.fn();
  const rpc = vi.fn();
  const ports = { ...job.ports, [name]: undefined, supabase: { from, rpc } };
  await expect(
    // Exercise the runtime check with a deliberately broken typed adapter.
    runJumiaWebOrderSync(
      job.scope,
      ports as Parameters<typeof runJumiaWebOrderSync>[1]
    )
  ).rejects.toThrow('unavailable');
  expect(job.ports.selectActiveIntegrations).not.toHaveBeenCalled();
  expect(job.ports.sendVendorRead).not.toHaveBeenCalled();
  expect(from).not.toHaveBeenCalled();
  expect(rpc).not.toHaveBeenCalled();
});
