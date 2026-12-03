import { expect, it, vi } from 'vitest';
import { order } from './order-sync.test-helpers';
import {
  canonicalId,
  checkpoint,
  empty,
  itemsPage,
  leaseId,
  listing,
  readyWindow,
  row,
  selection,
  setup,
  setupDenseWindow,
} from './web-order-sync.test-helpers';

vi.mock('@/env', () => ({}));
// Exercise the real driver and transport without wall-clock sleep or networking.
vi.mock('node:timers/promises', () => ({ setTimeout: async () => undefined }));

it('binds the exact fresh listing before comparing a completed member without rewriting it', async () => {
  const job = setup();
  const other = {
    ...order,
    id: 'next-order',
    updatedAt: '2026-04-25T09:02:00+01:00',
  };
  job.reply(
    {
      ...listing,
      isLastPage: false,
      nextToken: 'next-page',
      // Wire key order must not alter the v1 canonical fingerprint.
      orders: [Object.fromEntries(Object.entries(order).reverse())],
    },
    { ...listing, orders: [other] },
    { ...itemsPage, orderId: other.id },
    itemsPage
  );
  job.ports.attestOrderWindow.mockImplementationOnce(async (window) =>
    readyWindow(window, new Set([order.id]))
  );
  job.ports.persistCanonicalOrderAndItems.mockResolvedValueOnce({
    canonicalId,
    jumiaOrderId: other.id,
  });

  expect(await job.run()).toEqual({ failed: false, stockHeld: 0 });
  expect(job.ports.attestOrderWindow).toHaveBeenCalledExactlyOnceWith(
    {
      leaseId,
      credentialVersion: '1',
      scope: {
        environment: 'staging',
        merchantId: row.merchant_id,
        integrationId: row.id,
        shopId: 'shop-1',
        countryCode: 'NG',
        marketplaceKey: 'NG-RETAIL',
        authorizationId: row.jumia_authorization_id,
      },
      priorCursor: '2026-04-25T07:00:00.000Z',
      updatedAfter: '2026-04-25T06:50:00Z',
      updatedBefore: checkpoint,
      members: [
        {
          orderId: order.id,
          updatedAt: '2026-04-25T08:02:00.000Z',
          listingFingerprint:
            'v1:sha256:7c229c4cd9b312d28717ef54fa5d7a7aa5624a484dfe5eb1a8abc807d2b745ee',
          totalItems: 1,
        },
        {
          orderId: 'next-order',
          updatedAt: '2026-04-25T09:02:00+01:00',
          listingFingerprint:
            'v1:sha256:fd833461d7992e377d052608fd461b7c449dc4f015b0126b769f1b22466185d7',
          totalItems: 1,
        },
      ],
    },
    expect.any(AbortSignal)
  );
  expect(
    job.ports.sendVendorRead.mock.calls.map(([url]) =>
      new URL(url).searchParams.get('orderId')
    )
  ).toEqual([null, null, 'next-order', order.id]);
  expect(job.ports.claimOrderNotification).toHaveBeenCalledExactlyOnceWith(
    leaseId,
    'next-order',
    canonicalId,
    expect.any(AbortSignal)
  );
});

it.each([
  ['held', () => ({ status: 'held', reason: 'manifest_changed' })],
  ['missing', () => undefined],
  [
    'stale lease',
    (r) => ({ ...r, leaseId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' }),
  ],
  [
    'different merchant',
    (r) => ({ ...r, scope: { ...r.scope, merchantId: row.id } }),
  ],
  [
    'different shop',
    (r) => ({ ...r, scope: { ...r.scope, shopId: 'another' } }),
  ],
  [
    'different grant',
    (r) => ({ ...r, scope: { ...r.scope, authorizationId: row.id } }),
  ],
  ['different grant revision', (r) => ({ ...r, credentialVersion: '2' })],
  ['different prior cursor', (r) => ({ ...r, priorCursor: checkpoint })],
  ['different lower bound', (r) => ({ ...r, updatedAfter: checkpoint })],
  ['different upper bound', (r) => ({ ...r, updatedBefore: r.updatedAfter })],
  ['missing member', (r) => ({ ...r, members: r.members.slice(0, 1) })],
  [
    'duplicate member',
    (r) => ({ ...r, members: [r.members[0], r.members[0]] }),
  ],
  ['wrong member order', (r) => ({ ...r, members: [...r.members].reverse() })],
  [
    'different timestamp',
    (r) => ({
      ...r,
      members: [r.members[0], { ...r.members[1], updatedAt: checkpoint }],
    }),
  ],
  [
    'unknown status',
    (r) => ({
      ...r,
      members: [r.members[0], { ...r.members[1], status: 'unknown' }],
    }),
  ],
  [
    'unexpected member field',
    (r) => ({
      ...r,
      members: [r.members[0], { ...r.members[1], other: true }],
    }),
  ],
] satisfies [
  string,
  (receipt: ReturnType<typeof readyWindow>) => unknown,
][])('holds the entire window on a %s attestation before reading any items', async (_name, alter) => {
  const job = setup();
  job.reply({ ...listing, orders: [order, { ...order, id: 'next-order' }] });
  job.ports.attestOrderWindow.mockImplementationOnce(async (window) =>
    alter(readyWindow(window))
  );

  expect(await job.run()).toEqual({ failed: true, stockHeld: 0 });
  expect(job.ports.sendVendorRead).toHaveBeenCalledTimes(1);
  expect(job.ports.persistCanonicalOrderAndItems).not.toHaveBeenCalled();
  expect(job.ports.claimOrderNotification).not.toHaveBeenCalled();
  expect(job.ports.finish_jumia_order_scheduler_cursor).not.toHaveBeenCalled();
});

it('still requires independent storage finish when every member is attested completed', async () => {
  const job = setup();
  job.reply(listing, itemsPage);
  job.ports.attestOrderWindow.mockImplementationOnce(async (window) =>
    readyWindow(window, new Set([order.id]))
  );
  job.ports.finish_jumia_order_scheduler_cursor.mockResolvedValueOnce(false);

  expect(await job.run()).toEqual({ failed: true, stockHeld: 0 });
  expect(job.ports.sendVendorRead).toHaveBeenCalledTimes(2);
  expect(job.ports.finish_jumia_order_scheduler_cursor).toHaveBeenCalledOnce();
});

it.each([
  'lost acknowledgement',
  'cancelled',
])('cannot start work on an empty window after attestation was %s', async (kind) => {
  const job = setup();
  job.reply(empty);
  job.ports.attestOrderWindow.mockImplementationOnce(async (window) => {
    if (kind === 'lost acknowledgement') throw Error('unconfirmed');
    job.controller.abort();
    return readyWindow(window);
  });

  expect(await job.run()).toEqual({ failed: true, stockHeld: 0 });
  expect(job.ports.attestOrderWindow).toHaveBeenCalledOnce();
  expect(job.ports.finish_jumia_order_scheduler_cursor).not.toHaveBeenCalled();
});

it.each([
  ['timestamp', { updatedAt: '2026-04-25T08:02:00.000001Z' }],
  ['status without changing updatedAt', { status: 'cancelled' }],
  [
    'money without changing updatedAt',
    { totalAmountLocal: { ...order.totalAmountLocal, value: 249_000 } },
  ],
  [
    'shipping address without changing updatedAt',
    { shippingAddress: { ...order.shippingAddress, postalCode: '101010' } },
  ],
] as const)('holds a renewed window changed in %s even if its adapter repeats the old member receipt', async (_label, change) => {
  const job = setup();
  const ports = job.ports;
  const other = { ...order, id: 'next-order' };
  const renewedLease = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  ports.selectActiveIntegrations.mockResolvedValueOnce([selection()]);
  ports.selectActiveIntegrations.mockResolvedValueOnce([
    { ...selection(), leaseId: renewedLease },
  ]);
  ports.reserveVendorSlot
    .mockResolvedValueOnce({ consume: () => true })
    .mockResolvedValueOnce({ consume: () => true })
    .mockResolvedValueOnce(null);
  let firstReceipt: ReturnType<typeof readyWindow> | undefined;
  ports.attestOrderWindow.mockImplementation(async (window) => {
    if (window.leaseId === leaseId) {
      firstReceipt = readyWindow(window, new Set([order.id]));
      return readyWindow(window);
    }
    const fresh = readyWindow(window);
    return { ...fresh, members: [firstReceipt?.members[0], fresh.members[1]] };
  });
  ports.persistCanonicalOrderAndItems.mockResolvedValueOnce({
    canonicalId,
    jumiaOrderId: order.id,
  });
  ports.persistCanonicalOrderAndItems.mockResolvedValueOnce({
    canonicalId,
    jumiaOrderId: other.id,
  });
  job.reply(
    { ...listing, orders: [order, other] },
    itemsPage,
    { ...listing, orders: [{ ...order, ...change }, other] },
    { ...itemsPage, orderId: other.id }
  );
  expect(await job.run()).toEqual({ failed: true, stockHeld: 0 });
  expect(await job.run()).toEqual({ failed: true, stockHeld: 0 });

  expect(ports.attestOrderWindow).toHaveBeenCalledTimes(2);
  expect(
    ports.sendVendorRead.mock.calls.map(([url]) =>
      new URL(url).searchParams.get('orderId')
    )
  ).toEqual([null, order.id, null]);
  expect(job.sendClaimedNotification).toHaveBeenCalledOnce();
  expect(ports.persistCanonicalOrderAndItems).toHaveBeenCalledOnce();
  expect(ports.write_jumia_order_scheduler_cache).toHaveBeenCalledOnce();
  expect(ports.finish_jumia_order_scheduler_cursor).not.toHaveBeenCalled();
});

it('does not finish or redeliver a dense window when final comparison exhausts quota', async () => {
  const source = Array.from({ length: 1000 }, (_, index) => ({
    ...order,
    id: `dense-order-${index}`,
  }));
  const memberIds = source.map((member) => member.id);
  const job = setupDenseWindow(source);
  for (let tick = 1; tick <= 6; tick++) {
    expect(await job.runTick(tick, 200)).toEqual({
      failed: true,
      stockHeld: 0,
    });
    expect(job.completed.size).toBe(Math.min(tick * 190, 1_000));
    expect(job.finish).not.toHaveBeenCalled();
  }
  expect(job.itemReads).toEqual([...memberIds, ...memberIds.slice(0, 140)]);
  expect(job.settled).toEqual(memberIds);
  expect(job.listedTokens).toEqual(
    Array.from({ length: 6 }, () => [
      null,
      '100',
      '200',
      '300',
      '400',
      '500',
      '600',
      '700',
      '800',
      '900',
    ]).flat()
  );
});
