import { expect, it, vi } from 'vitest';
import { order } from './order-sync.test-helpers';
import { runJumiaWebOrderSync } from './web-order-sync';
import {
  empty,
  itemsPage,
  listing,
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
])('denies order outside leased listing window: %s', async (updatedAt) => {
  const j = setup();
  j.reply({ ...listing, orders: [{ ...order, updatedAt }] }, itemsPage);
  expect(await j.run()).toEqual({ failed: true, stockHeld: 0 });
  expect(j.ports.persistCanonicalOrderAndItems).not.toHaveBeenCalled();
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
  'write_jumia_order_scheduler_cache',
  'finish_jumia_order_scheduler_cursor',
  'claimOrderNotification',
  'persistCanonicalOrderAndItems',
] as const)('refuses a missing %s operation before touching generic fallbacks or the provider', async (name) => {
  const job = setup();
  const from = vi.fn();
  const rpc = vi.fn();
  const ports = { ...job.ports, [name]: undefined, supabase: { from, rpc } };
  await expect(runJumiaWebOrderSync(job.scope, ports)).rejects.toThrow(
    'unavailable'
  );
  expect(job.ports.selectActiveIntegrations).not.toHaveBeenCalled();
  expect(job.ports.sendVendorRead).not.toHaveBeenCalled();
  expect(from).not.toHaveBeenCalled();
  expect(rpc).not.toHaveBeenCalled();
});
