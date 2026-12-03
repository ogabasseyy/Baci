import { expect, it, vi } from 'vitest';
import { item, order } from './order-sync.test-helpers';
import {
  createJumiaWebOrderDurablePorts,
  type ExecuteJumiaOrderSql,
} from './web-order-durable-ports';
import { runJumiaWebOrderSync } from './web-order-sync';
import {
  canonicalId,
  checkpoint,
  itemsPage,
  leaseId,
  listing,
  readyWindow,
  row,
  setup,
} from './web-order-sync.test-helpers';

vi.mock('@/env', () => ({}));
vi.mock('node:timers/promises', () => ({ setTimeout: async () => undefined }));
const fingerprint =
  'v1:sha256:7c229c4cd9b312d28717ef54fa5d7a7aa5624a484dfe5eb1a8abc807d2b745ee';
const window = {
  leaseId,
  credentialVersion: '1',
  scope: {
    environment: 'staging' as const,
    merchantId: row.merchant_id,
    integrationId: row.id,
    authorizationId: row.jumia_authorization_id,
    countryCode: 'NG',
    shopId: 'shop-1',
    marketplaceKey: 'NG-RETAIL',
  },
  priorCursor: row.last_sync_at,
  updatedAfter: '2026-04-25T06:50:00Z',
  updatedBefore: checkpoint,
  members: [
    {
      orderId: order.id,
      updatedAt: '2026-04-25T08:02:00.000Z',
      listingFingerprint: fingerprint,
      totalItems: 1,
    },
  ],
};
function sqlDefaults(...[operation, args]: Parameters<ExecuteJumiaOrderSql>) {
  switch (operation) {
    case 'attest_work_window':
      return Promise.resolve(readyWindow(args.p_request));
    case 'import_work_member_with_cache':
      return Promise.resolve({ canonicalId, jumiaOrderId: order.id });
    case 'finish_work_window':
    case 'record_native_order_read_pressure':
    case 'verify_completed_work_member_sample':
      return Promise.resolve(true);
  }
}

it('composes the real dormant driver through the exact three SQL operations', async () => {
  const execute = vi.fn<ExecuteJumiaOrderSql>(sqlDefaults);
  const job = setup();
  job.reply(listing, itemsPage);
  const ports = createJumiaWebOrderDurablePorts(execute);
  expect(
    await runJumiaWebOrderSync(job.scope, { ...job.ports, ...ports })
  ).toEqual({ failed: false, stockHeld: 0 });
  expect(execute).toHaveBeenNthCalledWith(
    1,
    'attest_work_window',
    { p_request: window },
    expect.any(AbortSignal)
  );
  expect(execute).toHaveBeenNthCalledWith(
    2,
    'import_work_member_with_cache',
    {
      p_lease: leaseId,
      p_order: 'jumia-order-1',
      p_listing: fingerprint,
      p_cache_frame: expect.objectContaining({
        status: 'ready_to_ship',
        total_amount: 250_000,
        items: [expect.objectContaining({ paidPrice: 245_000 })],
      }),
      p_projection: {
        order_number: 'JUMIA-12345',
        customer_name: 'Ada Lovelace',
        customer_email: 'jumia-jumia-order-1@marketplace.usebaci.local',
        customer_phone: '',
        shipping_status: 'shipped',
        payment_status: 'paid',
        total: 250_000,
        subtotal: 255_000,
        shipping_fee: 0,
        tax_amount: 0,
        discount_amount: 5_000,
        currency: 'NGN',
        original_currency: 'NGN',
        original_total: 255_000,
        notes: 'Imported from Jumia order 12345',
        shipping_address: {
          address: '10 Jumia Road',
          address_line1: '10 Jumia Road',
          city: 'Lagos',
          state: 'Lagos',
          postal_code: '100001',
          country: 'Nigeria',
        },
        created_at: '2026-04-25T08:01:00.000Z',
        updated_at: '2026-04-25T08:02:00.000Z',
        jumia_order_number: '12345',
        jumia_status: 'ready_to_ship',
        expected_item_count: 1,
      },
      p_items: [
        {
          product_id: null,
          name: 'Samsung Phone',
          price: 245_000,
          quantity: 1,
          image_url: 'https://example.com/phone.jpg',
          line_id: 1,
          line_extension_amount: 245_000,
          item_description: 'Samsung Phone',
          sellers_item_id: 'SKU-1',
          fulfillment_data: {
            source_platform: 'jumia',
            jumia_order_item_id: 'item-1',
            seller_sku: 'SKU-1',
            status: 'ready_to_ship',
          },
        },
      ],
    },
    expect.any(AbortSignal)
  );
  expect(execute).toHaveBeenNthCalledWith(
    3,
    'finish_work_window',
    { p_lease: leaseId, p_upper: checkpoint },
    expect.any(AbortSignal)
  );
  expect(execute).toHaveBeenCalledTimes(3);
  expect(job.ports.claimOrderNotification).toHaveBeenCalledOnce();
});
it.each([
  'unconfirmed commit',
  'late fulfillment',
  'late rejection',
])('holds an import with %s without waiting for SQL or resuming effects', async (kind) => {
  const job = setup();
  const started = Promise.withResolvers<AbortSignal>();
  const pending = Promise.withResolvers<unknown>();
  const execute = vi.fn<ExecuteJumiaOrderSql>((...call) => {
    if (call[0] !== 'import_work_member_with_cache')
      return sqlDefaults(...call);
    started.resolve(call[2]);
    return pending.promise;
  });
  job.reply(listing, itemsPage);
  const run = runJumiaWebOrderSync(job.scope, {
    ...job.ports,
    ...createJumiaWebOrderDurablePorts(execute),
  });
  const remove = vi.spyOn(await started.promise, 'removeEventListener');
  if (kind === 'unconfirmed commit') pending.reject(Error(kind));
  else job.controller.abort();
  const outcome = await Promise.race([
    run,
    new Promise((resolve) => setImmediate(resolve, 'still pending')),
  ]);
  if (kind === 'late fulfillment')
    pending.resolve({ canonicalId, jumiaOrderId: order.id });
  if (kind === 'late rejection') pending.reject(Error(kind));
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(outcome).toEqual({ failed: true, stockHeld: 0 });
  expect(remove).toHaveBeenCalledExactlyOnceWith('abort', expect.any(Function));
  expect(execute.mock.calls.map(([operation]) => operation)).toEqual([
    'attest_work_window',
    'import_work_member_with_cache',
  ]);
  expect(job.ports.write_jumia_order_scheduler_cache).not.toHaveBeenCalled();
  expect(job.ports.claimOrderNotification).not.toHaveBeenCalled();
});
it('refuses mismatched receipt scope and an unsupported OAuth-shaped request', async () => {
  const signal = new AbortController().signal;
  const execute = vi.fn<ExecuteJumiaOrderSql>(async () => ({
    ...readyWindow(window),
    scope: { ...window.scope, merchantId: row.id },
  }));
  const ports = createJumiaWebOrderDurablePorts(execute);
  expect(await ports.attestOrderWindow(window, signal)).toBeNull();
  expect(
    await ports.attestOrderWindow(
      {
        ...window,
        scope: {
          ...window.scope,
          authorizationId: null,
          marketplaceKey: 'oauth',
        },
      },
      signal
    )
  ).toBeNull();
  expect(execute).toHaveBeenCalledOnce();
});

it('passes through only the overflow diagnosis supported by the exact supplied manifest', async () => {
  const signal = new AbortController().signal;
  const held = { status: 'held', reason: 'manifest_limit' };
  const execute = vi.fn<ExecuteJumiaOrderSql>().mockResolvedValue(held);
  const ports = createJumiaWebOrderDurablePorts(execute);
  const oversized = {
    ...window,
    members: Array.from({ length: 1_001 }, (_, index) => ({
      ...window.members[0],
      orderId: `prefix-${index}`,
    })),
  };
  expect(await ports.attestOrderWindow(window, signal)).toBeNull();
  expect(await ports.attestOrderWindow(oversized, signal)).toEqual(held);
  execute.mockResolvedValueOnce(readyWindow(oversized));
  expect(await ports.attestOrderWindow(oversized, signal)).toBeNull();
  execute.mockClear();
  const oversizedEncoding = {
    ...oversized,
    members: oversized.members.map((member) => ({
      ...member,
      orderId: '\u0001'.repeat(240) + member.orderId,
    })),
  };
  expect(await ports.attestOrderWindow(oversizedEncoding, signal)).toBeNull();
  expect(execute).not.toHaveBeenCalled();
});

it('refuses item scope/count mismatch and malformed acknowledgements', async () => {
  const signal = new AbortController().signal;
  const execute = vi
    .fn<ExecuteJumiaOrderSql>()
    .mockResolvedValue({ canonicalId, jumiaOrderId: 'foreign-order' });
  const ports = createJumiaWebOrderDurablePorts(execute);
  expect(
    await ports.persistCanonicalOrderAndItems(
      leaseId,
      order,
      [{ ...item, shopId: 'foreign' }],
      signal
    )
  ).toBeNull();
  expect(
    await ports.persistCanonicalOrderAndItems(
      leaseId,
      { ...order, totalItems: 2 },
      [item],
      signal
    )
  ).toBeNull();
  expect(execute).not.toHaveBeenCalled();
  expect(
    await ports.persistCanonicalOrderAndItems(leaseId, order, [item], signal)
  ).toBeNull();
  execute.mockResolvedValueOnce({
    canonicalId,
    jumiaOrderId: order.id,
    trackingToken: 'not-receipt-data',
  });
  expect(
    await ports.persistCanonicalOrderAndItems(leaseId, order, [item], signal)
  ).toBeNull();
  expect(execute).toHaveBeenCalledTimes(2);
});

it('does not write after cancellation or coerce a finish acknowledgement', async () => {
  const controller = new AbortController();
  const add = vi.spyOn(controller.signal, 'addEventListener');
  const remove = vi.spyOn(controller.signal, 'removeEventListener');
  const execute = vi
    .fn<ExecuteJumiaOrderSql>()
    .mockImplementationOnce(async () => {
      controller.abort();
      return true;
    })
    .mockResolvedValueOnce('true');
  const { finish_jumia_order_scheduler_cursor: finish } =
    createJumiaWebOrderDurablePorts(execute);
  const args = { p_lease_id: leaseId, p_last_sync_at: checkpoint };
  expect(await finish(args, controller.signal)).toBe(false);
  expect(await finish(args, controller.signal)).toBe(false);
  const live = new AbortController().signal;
  expect(
    await finish({ ...args, p_last_sync_at: '2026-04-25T09:00:00.000Z' }, live)
  ).toBe(false);
  expect(await finish(args, live)).toBe(false);
  expect(execute).toHaveBeenCalledTimes(2);
  expect(add).toHaveBeenCalledOnce();
  expect(remove).toHaveBeenCalledExactlyOnceWith(
    'abort',
    add.mock.calls[0]?.[1]
  );
});
